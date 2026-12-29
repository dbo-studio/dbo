import api from '@/api';
import { canUseCli } from '@/core/auth/permissions';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';
import locales from '@/locales';
import { summarizeDocuments } from '@/core/utils/queryResultSummary';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useAuthStore } from '@/store/authStore/auth.store';
import { useDataStore } from '@/store/dataStore/data.store';
import { useTheme } from '@mui/material';
import { Terminal, useTerminal } from '@wterm/react';
import '@wterm/react/css';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useEffect, useRef } from 'react';
import { bold, cyan, dim, formatResult, red, sanitize } from './format';
import { complete, highlight, type TerminalLanguage, type TerminalSchema } from './language';

type DbTerminalProps = {
  connectionId: number;
  /** SQL statements end with `;` and may span lines; MongoDB and Redis take one command per line. */
  language: TerminalLanguage;
  /** Shown in the prompt. */
  label: string;
};

const MAX_HISTORY = 200;
// Keys the line editor understands. Anything else (other escape sequences, function keys) is ignored.
const KEY = {
  enter: '\r',
  backspace: '\u007f',
  ctrlC: '\u0003',
  ctrlL: '\u000c',
  ctrlU: '\u0015',
  ctrlA: '\u0001',
  ctrlE: '\u0005',
  tab: '\t',
  up: '\u001b[A',
  down: '\u001b[B',
  right: '\u001b[C',
  left: '\u001b[D',
  home: '\u001b[H',
  end: '\u001b[F',
  delete: '\u001b[3~'
} as const;
// Alt or Ctrl with an arrow jumps a word.
const WORD_LEFT = ['\u001b[1;3D', '\u001b[1;5D'];
const WORD_RIGHT = ['\u001b[1;3C', '\u001b[1;5C'];
const MAX_LISTED = 60;

const histories = new Map<number, string[]>();
// The database last chosen with `use`; the server keeps it for the connection, so it outlives this component.
const usedDatabases = new Map<number, string>();

/**
 * A terminal for SQL and NoSQL connections. There is no shell behind it: each submitted line is one request to
 * `POST /cli/run`, which applies the same Safe Mode as the editors. Nothing typed or pasted runs without Enter.
 */
export default function DbTerminal({ connectionId, language, label }: DbTerminalProps): JSX.Element {
  const mode = useAuthStore((s) => s.mode);
  const user = useAuthStore((s) => s.user);
  const allowed = canUseCli(mode, user);
  const { palette } = useTheme();
  // ANSI colors come from the app palette so the terminal follows the theme; bright variants use the .light shade.
  const ansi = [
    palette.background.default,
    palette.error.main,
    palette.success.main,
    palette.warning.main,
    palette.info.main,
    palette.secondary.main,
    palette.primary.main,
    palette.text.primary,
    palette.text.secondary,
    palette.error.light,
    palette.success.light,
    palette.warning.light,
    palette.info.light,
    palette.secondary.light,
    palette.primary.light,
    palette.text.primary
  ];

  const { ref: terminalRef, write, focus } = useTerminal();
  const lineRef = useRef('');
  const cursorRef = useRef(0); // index in the line
  const cursorRowRef = useRef(0); // screen row of the cursor, counted from the prompt's row (long lines wrap)
  const colsRef = useRef(80);
  const fieldsRef = useRef(new Map<string, string[] | undefined>());
  const pendingRef = useRef(''); // SQL statement lines collected so far
  const historyCursorRef = useRef<number | null>(null); // position in history while browsing it
  const runningRef = useRef<AbortController | null>(null);

  const history = (): string[] => {
    const list = histories.get(connectionId) ?? [];
    histories.set(connectionId, list);
    return list;
  };

  const prompt = (): string => (pendingRef.current ? dim('    -> ') : bold(cyan(`${sanitize(label)}`)) + bold('> '));

  const showPrompt = (): void => {
    cursorRowRef.current = 0;
    write(`\r\n${prompt()}`);
  };

  const { data: names } = useQuery({
    queryKey: ['autocomplete', connectionId, 'terminal'],
    queryFn: () => api.query.autoComplete({ connectionId }),
    enabled: allowed && language !== 'redis',
    retry: false
  });

  /** Fields are sampled by the server on first use; the line is redrawn once they arrive. */
  const fields = (collection: string): string[] | undefined => {
    const container = names?.tables.find((t) => {
      const slash = t.indexOf('/');
      const database = usedDatabases.get(connectionId);
      return t.slice(slash + 1) === collection && (!database || t.slice(0, slash) === database);
    });
    if (!container) return undefined;
    if (!fieldsRef.current.has(container)) {
      fieldsRef.current.set(container, undefined);
      void api.nosql
        .describe(connectionId, container)
        .then((spec) => {
          fieldsRef.current.set(
            container,
            (spec.fields ?? []).map((f) => f.name)
          );
          if (!runningRef.current && lineRef.current) redraw();
        })
        .catch(() => undefined);
    }
    return fieldsRef.current.get(container);
  };

  const suggest = (): ReturnType<typeof complete> => {
    const schema: TerminalSchema = { ...names, database: usedDatabases.get(connectionId), fields };
    return complete(lineRef.current, cursorRef.current, language, schema, pendingRef.current);
  };

  /** The rest of the best match, shown dim after the cursor; Right or Tab accepts it. */
  const ghost = (): string => {
    if (cursorRef.current < lineRef.current.length) return '';
    const { word, options } = suggest();
    return word.length < 2 ? '' : (options.find((o) => o.length > word.length)?.slice(word.length) ?? '');
  };

  /** Repaints the whole input line and puts the cursor at its index. */
  // A recalled multi-line statement keeps its line breaks (a `--` comment ends at one); each shows as ↵.
  // shortcut: every character counts as one column; measure widths if CJK or emoji input matters.
  const redraw = (withGhost = true): void => {
    const cols = colsRef.current;
    const line = lineRef.current;
    const hint = withGhost ? ghost() : '';
    const promptWidth = pendingRef.current ? 7 : sanitize(label).length + 2;
    const end = promptWidth + line.length + hint.length;
    const at = promptWidth + cursorRef.current;
    const up = (n: number): string => (n > 0 ? `\u001b[${n}A` : '');
    const right = at % cols;

    write(
      `${up(cursorRowRef.current)}\r\u001b[J${prompt()}${highlight(line, language).replace(/\n/g, dim('↵'))}${hint && dim(hint)}` +
        // A line that exactly fills the row leaves the cursor on it; a space moves it to the next one.
        (end % cols === 0 ? ' ' : '') +
        `${up(Math.floor(end / cols) - Math.floor(at / cols))}\r${right > 0 ? `\u001b[${right}C` : ''}`
    );
    cursorRowRef.current = Math.floor(at / cols);
  };

  const setLine = (text: string, cursor = text.length): void => {
    lineRef.current = text;
    cursorRef.current = cursor;
    redraw();
  };

  const moveTo = (cursor: number): void => {
    cursorRef.current = Math.min(Math.max(cursor, 0), lineRef.current.length);
    redraw();
  };

  const insert = (text: string, replace = 0): void => {
    const line = lineRef.current;
    const at = cursorRef.current;
    setLine(line.slice(0, at - replace) + text + line.slice(at), at - replace + text.length);
  };

  /** Leaves the line as typed with the cursor after it, so output starts below it. */
  const closeLine = (): void => {
    cursorRef.current = lineRef.current.length;
    redraw(false);
    cursorRowRef.current = 0;
  };

  /** Tab: accept the only match or the shared prefix; when that adds nothing, list the matches. */
  const completeWord = (): void => {
    const { word, options } = suggest();
    if (options.length === 0) return;

    let shared = options[0];
    for (const option of options) {
      while (!option.toLowerCase().startsWith(shared.toLowerCase())) shared = shared.slice(0, -1);
    }
    if (options.length === 1 || shared.length > word.length) {
      insert(shared, word.length);
      return;
    }

    const more = options.length > MAX_LISTED ? `  … +${options.length - MAX_LISTED}` : '';
    const at = cursorRef.current;
    closeLine();
    write(`\r\n${dim(options.slice(0, MAX_LISTED).join('  ') + more)}\r\n`);
    moveTo(at);
  };

  /** Resolves true when the statement ran; false when it failed, was cancelled or declined. */
  const run = async (input: string): Promise<boolean> => {
    const controller = new AbortController();
    runningRef.current = controller;
    const use = language === 'mongo' ? [...input.matchAll(/(?:^|;)\s*use\s+([^\s;]+)/g)].at(-1)?.[1] : undefined;

    try {
      const result = await withSafeModeRetry((confirmed) =>
        api.cli.run({ connectionId, input, confirmed }, controller.signal)
      );
      write(`${result === undefined ? dim(locales.cli_not_run) : formatResult(result).join('\r\n')}`);
      if (use && result !== undefined) usedDatabases.set(connectionId, use);
      // The assistant sees what this command returned.
      if (result !== undefined) {
        const ai = useAiStore.getState();
        ai.updateContext({
          ...ai.context,
          selectedQuery: input,
          queryResultSummary: summarizeDocuments(result.output)
        });
      }
      return result !== undefined;
    } catch (e) {
      if (controller.signal.aborted) {
        write(red('^C'));
      } else {
        const message = (e as { response?: { data?: { message?: string } } }).response?.data?.message;
        write(red(sanitize(message ?? locales.action_failed).replace(/\r?\n/g, '\r\n')));
      }
      return false;
    } finally {
      runningRef.current = null;
      showPrompt();
      // A command handed over while this one ran waits for it, then runs.
      applyPendingRef.current();
    }
  };

  const submit = (): void => {
    closeLine();
    const text = lineRef.current.trim();
    lineRef.current = '';
    cursorRef.current = 0;
    historyCursorRef.current = null;

    if (!text && !pendingRef.current) {
      showPrompt();
      return;
    }

    if (!pendingRef.current && text === 'clear') {
      write('\u001b[2J\u001b[H');
      write(prompt());
      return;
    }

    if (!pendingRef.current && text === 'help') {
      write(`\r\n${locales.cli_help}`);
      showPrompt();
      return;
    }

    // SQL runs when the statement ends with `;`; until then lines are collected.
    if (language === 'sql' && !text.endsWith(';')) {
      pendingRef.current = `${pendingRef.current}${text}\n`;
      write(`\r\n${prompt()}`);
      return;
    }

    const input = `${pendingRef.current}${text}`.trim();
    pendingRef.current = '';

    const list = history();
    if (list[list.length - 1] !== input) list.push(input);
    if (list.length > MAX_HISTORY) list.shift();

    write('\r\n');
    void run(input);
  };

  const recall = (dir: -1 | 1): void => {
    const list = history();
    if (list.length === 0) return;
    const next = Math.min(Math.max((historyCursorRef.current ?? list.length) + dir, 0), list.length);
    historyCursorRef.current = next;
    setLine(list[next] ?? '');
  };

  const startedRef = useRef(false);

  /** Applies a command handed over from outside (a chat code block): run it, or leave it on the prompt. */
  const applyPending = (): void => {
    const store = useDataStore.getState();
    const pendingCommand = store.pendingTerminalCommand;
    if (!pendingCommand || !startedRef.current || runningRef.current) return;
    store.clearPendingTerminalCommand();

    const lines = pendingCommand.command
      .split('\n')
      .map((l) => sanitize(l.trim()))
      .filter(Boolean);
    if (lines.length === 0) return;

    if (!pendingCommand.run) {
      setLine(lines[0]);
      return;
    }

    void (async (): Promise<void> => {
      for (const input of lines) {
        const list = history();
        if (list[list.length - 1] !== input) list.push(input);
        write(`${highlight(input, language)}\r\n`);
        // A failed or declined line stops the rest: later lines may depend on it.
        if (!(await run(input))) return;
      }
    })();
  };
  const applyPendingRef = useLatestRef(applyPending);
  const pendingCommand = useDataStore((s) => s.pendingTerminalCommand);

  useEffect(() => {
    if (pendingCommand) applyPendingRef.current();
  }, [applyPendingRef, pendingCommand]);

  const start = (): void => {
    if (startedRef.current) return;
    startedRef.current = true;
    write(`${dim(locales.cli_welcome)}\r\n${prompt()}`);
    applyPendingRef.current();
  };

  const handleData = (data: string): void => {
    // A running statement only accepts Ctrl+C.
    if (runningRef.current) {
      if (data === KEY.ctrlC) {
        runningRef.current.abort();
        void api.cli.cancel().catch(() => undefined);
      }
      return;
    }

    // Typed keys arrive one at a time; anything longer that is not an escape sequence is a paste. A paste is
    // flattened to one line and shown, never executed: the user reviews it and presses Enter.
    if (data.length > 1 && !data.startsWith('\u001b')) {
      // SQL keeps its line breaks: a `--` comment must still end at its own line. They show as ↵.
      const pasted =
        language === 'sql' ? data.replace(/\r\n?/g, '\n').replace(/\t+/g, ' ') : data.replace(/[\r\n\t]+/g, ' ');
      insert(sanitize(pasted));
      return;
    }

    const line = lineRef.current;
    const at = cursorRef.current;

    if (WORD_LEFT.includes(data)) {
      moveTo(line.slice(0, at).replace(/[\p{L}\p{N}_$]*[^\p{L}\p{N}_$]*$/u, '').length);
      return;
    }
    if (WORD_RIGHT.includes(data)) {
      moveTo(at + (/^[^\p{L}\p{N}_$]*[\p{L}\p{N}_$]*/u.exec(line.slice(at))?.[0].length ?? 0));
      return;
    }

    switch (data) {
      case KEY.enter:
        submit();
        return;
      case KEY.backspace:
        if (at > 0) insert('', 1);
        return;
      case KEY.delete:
        setLine(line.slice(0, at) + line.slice(at + 1), at);
        return;
      case KEY.left:
        moveTo(at - 1);
        return;
      case KEY.right: {
        const hint = ghost();
        if (hint) insert(hint);
        else moveTo(at + 1);
        return;
      }
      case KEY.home:
      case KEY.ctrlA:
        moveTo(0);
        return;
      case KEY.end:
      case KEY.ctrlE:
        moveTo(line.length);
        return;
      case KEY.tab:
        completeWord();
        return;
      case KEY.ctrlC:
        closeLine();
        lineRef.current = '';
        cursorRef.current = 0;
        pendingRef.current = '';
        write(red('^C'));
        showPrompt();
        return;
      case KEY.ctrlL:
        write('\u001b[2J\u001b[H');
        cursorRowRef.current = 0;
        redraw();
        return;
      case KEY.ctrlU:
        setLine('');
        return;
      case KEY.up:
        recall(-1);
        return;
      case KEY.down:
        recall(1);
        return;
      default:
        // Printable single characters only; control characters and unknown escapes are dropped.
        if (data.length === 1 && data >= ' ' && data !== '\u007f') {
          insert(data);
        }
    }
  };

  // Leaving the tab cancels a running statement server-side.
  useEffect(
    () => (): void => {
      if (runningRef.current) {
        runningRef.current.abort();
        void api.cli.cancel().catch(() => undefined);
      }
    },
    []
  );

  if (!allowed) {
    return <div style={{ padding: 12 }}>{locales.cli_no_permission}</div>;
  }

  return (
    <Terminal
      ref={terminalRef}
      autoResize
      cursorBlink
      webmcp={false}
      style={
        {
          height: '100%',
          width: '100%',
          borderRadius: 0,
          boxShadow: 'none',
          padding: '8px 12px',
          '--term-bg': palette.background.default,
          '--term-fg': palette.text.primary,
          '--term-cursor': palette.primary.main,
          '--term-font-family': 'ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, Consolas, monospace',
          '--term-font-size': '13px',
          '--term-line-height': '1.35',
          '--term-row-height': '18px',
          ...Object.fromEntries(ansi.map((c, i) => [`--term-color-${i}`, c]))
        } as React.CSSProperties
      }
      data-testid='db-terminal'
      // The welcome text waits for the first resize so it is laid out at the real width, not the 80-column default.
      onResize={(cols): void => {
        colsRef.current = cols;
        // The terminal rewraps the line, which moves the cursor's row.
        const promptWidth = pendingRef.current ? 7 : sanitize(label).length + 2;
        cursorRowRef.current = Math.floor((promptWidth + cursorRef.current) / cols);
        start();
      }}
      onReady={(): void => {
        focus();
        window.setTimeout(start, 250);
      }}
      onData={handleData}
    />
  );
}
