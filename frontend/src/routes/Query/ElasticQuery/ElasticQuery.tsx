import api from '@/api';
import EmptyState from '@/components/base/EmptyState/EmptyState';
import {
  ELASTIC_LANGUAGE,
  registerElasticLanguage,
  setElasticContext
} from '@/components/base/ElasticEditor/elasticLanguage';
import { setupLanguage } from '@/components/base/InlineSqlEditor/helpers/languageSetup';
import ResizableYBox from '@/components/base/ResizableBox/ResizableYBox';
import { editorConfig } from '@/components/base/SqlEditor/helpers/editorConfig';
import {
  elasticConsoleInput,
  elasticRows,
  formatElasticRequests,
  hasElasticScript,
  isElasticSql,
  readSqlPages
} from '@/core/db/elasticConsole';
import { elasticErrorText, elasticGet, type ElasticConsoleResponse } from '@/core/db/elasticRequest';
import { shortcuts } from '@/core/utils';
import { summarizeDocuments } from '@/core/utils/queryResultSummary';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';
import { useCurrentConnection, useSelectedTab } from '@/hooks';
import { useAiBridge } from '@/hooks/useAiBridge';
import { useLatestRef } from '@/hooks/useLatestRef';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useDataStore } from '@/store/dataStore/data.store';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import type { EditorTabType } from '@/types';
import Editor, { useMonaco, type OnMount } from '@monaco-editor/react';
import { Alert, Box, Button, CircularProgress, Menu, MenuItem } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type * as Monaco from 'monaco-editor';
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { asDocs, downloadResult, toTable } from '../documentResult';
import { QueryContainerStyled, QueryEditorBoxStyled } from '../Query.styled';
import QueryEditorActionBar from '../QueryEditorActionBar/QueryEditorActionBar';
import ElasticResult from './ElasticResult';

/** `message` is set when the run itself failed; a request the cluster refused is an answer with an error. */
type Outcome = { input: string; answers: ElasticConsoleResponse[]; message?: string };

// Results outlive tab switches (the panel remounts) but not the page.
const outcomes = new Map<string, Outcome>();

function failureText(e: unknown): string {
  return (
    elasticErrorText(e) ??
    (e as { response?: { data?: { message?: string } } }).response?.data?.message ??
    locales.action_failed
  );
}

/** Editor tab for Elasticsearch and OpenSearch: `METHOD /path` requests with JSON bodies, or one SQL statement. */
export default function ElasticQuery(): JSX.Element {
  const tab = useSelectedTab<EditorTabType>();
  const tabId = tab?.id ?? '';
  const connection = useCurrentConnection();
  const connectionId = connection?.id ?? 0;
  const isOpenSearch = connection?.type === 'opensearch';
  const monaco = useMonaco();
  const queryClient = useQueryClient();
  const theme = useSettingStore((s) => s.theme);
  const updateQuery = useTabStore((s) => s.updateQuery);
  const { askAboutSelection, askAboutError } = useAiBridge();

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const [value, setValue] = useState(() => useTabStore.getState().getQuery(tabId));
  const [revision, setRevision] = useState(tab?.textRevision);
  // A file reloaded from disk replaces the text without changing the tab.
  if (tab?.textRevision !== revision) {
    setRevision(tab?.textRevision);
    setValue(useTabStore.getState().getQuery(tabId));
  }

  const [outcome, setOutcome] = useState<Outcome | undefined>(() => outcomes.get(tabId));
  const [shown, setShown] = useState(() => Math.max(0, (outcomes.get(tabId)?.answers.length ?? 0) - 1));
  const [view, setView] = useState<'table' | 'json'>('table');
  const [running, setRunning] = useState(false);
  const [exportAnchor, setExportAnchor] = useState<HTMLElement | null>(null);

  const answer = outcome?.answers[shown];
  const table = useMemo(() => {
    const docs = answer && !answer.error ? asDocs(elasticRows(answer.body)) : undefined;
    return docs && toTable(docs);
  }, [answer]);

  const { data: indices } = useQuery({
    queryKey: ['elastic', connectionId, 'editor-indices'],
    queryFn: () => elasticGet<{ index: string }[]>(connectionId, '/_cat/indices?format=json&h=index&s=index'),
    enabled: !!connection,
    retry: false
  });

  useEffect(() => {
    if (!monaco) return;
    registerElasticLanguage(monaco);
    void setupLanguage(monaco, theme.editorTheme);
  }, [monaco, theme.editorTheme]);

  useEffect(() => {
    setElasticContext({
      indices: (indices ?? []).map((i) => i.index),
      fields: (index) =>
        queryClient
          .fetchQuery({
            queryKey: ['nosql', 'describe', connectionId, index],
            queryFn: () => api.nosql.describe(connectionId, index),
            staleTime: 60_000,
            retry: false
          })
          .then((spec) => (spec.fields ?? []).map((f) => f.name))
          .catch(() => [])
    });
    return () => setElasticContext(undefined);
  }, [indices, connectionId, queryClient]);

  const change = (next: string): void => {
    setValue(next);
    updateQuery(next, tabId);
  };

  const selectedText = (): string => {
    const editor = editorRef.current;
    const selection = editor?.getSelection();
    const selected = selection && !selection.isEmpty() ? editor?.getModel()?.getValueInRange(selection) : undefined;
    return (selected ?? editor?.getValue() ?? value).trim();
  };

  const finish = (next: Outcome): void => {
    outcomes.set(tabId, next);
    setOutcome(next);
    // A run stops at the first refusal, so the last answer is the one to look at.
    setShown(Math.max(0, next.answers.length - 1));
  };

  const run = async (override?: string): Promise<void> => {
    const input = (override ?? selectedText()).trim();
    if (!input || controllerRef.current) return;

    const abort = new AbortController();
    controllerRef.current = abort;
    setRunning(true);
    try {
      const sent = elasticConsoleInput(input, isOpenSearch);
      const output = (await withSafeModeRetry(
        (confirmed) => api.nosql.runCommand({ connectionId, input: sent, confirmed, history: true }, abort.signal),
        connectionId
      )) as ElasticConsoleResponse[] | undefined;
      if (!output) return;

      const answers = isElasticSql(input) && !output[0].error ? [await readSqlPages(connectionId, output[0])] : output;
      finish({ input, answers });

      const last = answers[answers.length - 1];
      const ai = useAiStore.getState();
      ai.updateContext({ ...ai.context, queryResultSummary: summarizeDocuments(elasticRows(last.body) ?? last.body) });
      void queryClient.invalidateQueries({ queryKey: ['histories', connectionId] });
    } catch (e) {
      finish({ input, answers: [], message: abort.signal.aborted ? locales.query_cancelled : failureText(e) });
    } finally {
      controllerRef.current = null;
      setRunning(false);
    }
  };

  // The editor's actions are bound once at mount; keep them pointing at the latest handlers.
  const runRef = useLatestRef(run);
  const askRef = useLatestRef(askAboutSelection);

  // Statements opened from elsewhere (history, a snippet, the assistant), some to run right away.
  const pending = useDataStore((s) => s.pendingEditorQueryRun);
  const clearPending = useDataStore((s) => s.clearPendingEditorQueryRun);
  const changeRef = useLatestRef(change);

  useEffect(() => {
    if (!pending || pending.tabId !== tabId) return;
    clearPending();
    const open = async (): Promise<void> => {
      changeRef.current(pending.query);
      if (pending.run) await runRef.current(pending.query);
    };
    void open();
  }, [pending, tabId, clearPending, changeRef, runRef]);

  const handleMount: OnMount = (editor) => {
    editorRef.current = editor;
    editor.addAction({
      id: 'elastic-run',
      label: shortcuts.runQuery.label,
      keybindings: shortcuts.runQuery.monaco ?? [],
      run: (): void => void runRef.current()
    });

    // The same explain / optimize / fix entries the SQL editor has in its right-click menu.
    const ai = [
      ['explain', locales.ai_explain_selection],
      ['optimize', locales.ai_optimize_selection],
      ['fix', locales.ai_fix_selection]
    ] as const;
    ai.forEach(([action, label], i) =>
      editor.addAction({
        id: `ai-${action}-selection`,
        label,
        contextMenuGroupId: 'ai',
        contextMenuOrder: i + 1,
        run: (): void => {
          const text = selectedText();
          if (text) askRef.current(text, action);
        }
      })
    );
  };

  const format = (): void => {
    try {
      change(formatElasticRequests(value));
    } catch {
      toast.error(locales.action_failed);
    }
  };

  const explain = (): void => {
    const text = selectedText();
    if (text) askAboutSelection(text, 'explain');
  };

  const download = (kind: 'json' | 'csv'): void => {
    setExportAnchor(null);
    if (!answer || answer.error) {
      toast.error(locales.empty_query);
      return;
    }
    downloadResult('elasticsearch-result', kind, answer.body, table);
  };

  return (
    <>
      <QueryEditorActionBar
        loading={running}
        onStop={(): void => controllerRef.current?.abort()}
        databases={[]}
        schemas={[]}
        onFormat={(): void => undefined}
        onRunQuery={(): void => void run()}
        onAiExplain={explain}
        formatQuery={format}
        onExport={setExportAnchor}
      />
      <Menu anchorEl={exportAnchor} open={!!exportAnchor} onClose={(): void => setExportAnchor(null)}>
        <MenuItem onClick={(): void => download('json')}>JSON</MenuItem>
        <MenuItem disabled={!table} onClick={(): void => download('csv')}>
          CSV
        </MenuItem>
      </Menu>
      {hasElasticScript(value) && (
        <Alert severity='warning' data-testid='es-script-warning'>
          {locales.es_script_warning}
        </Alert>
      )}
      <QueryContainerStyled>
        <QueryEditorBoxStyled data-testid='elastic-editor'>
          <Editor
            height='100%'
            width='100%'
            theme={theme.editorTheme}
            language={ELASTIC_LANGUAGE}
            value={value}
            options={{
              ...editorConfig,
              quickSuggestions: { other: true, strings: true, comments: false },
              suggestOnTriggerCharacters: true,
              wordBasedSuggestions: 'off',
              lineNumbers: 'on',
              folding: true,
              showFoldingControls: 'always'
            }}
            onMount={handleMount}
            onChange={(v): void => change(v ?? '')}
            loading={<CircularProgress aria-label={locales.loading} sx={{ m: 2 }} />}
          />
        </QueryEditorBoxStyled>
        <ResizableYBox height={280} direction='btt'>
          <Box sx={{ height: '100%', display: 'flex' }} data-testid='elastic-result'>
            {!outcome ? (
              <EmptyState icon='sql' title={locales.query_empty_results_title} description={locales.es_console_hint} />
            ) : answer ? (
              <ElasticResult
                answers={outcome.answers}
                shown={shown}
                table={table}
                view={view}
                loading={running}
                onShow={setShown}
                onView={setView}
                onFix={(): void => askAboutError(outcome.input)}
              />
            ) : (
              <Box sx={{ width: '100%' }}>
                <Alert
                  severity='error'
                  action={
                    <Button data-testid='elastic-fix-with-ai' onClick={(): void => askAboutError(outcome.input)}>
                      {locales.ai_fix_with_ai}
                    </Button>
                  }
                >
                  {outcome.message}
                </Alert>
              </Box>
            )}
          </Box>
        </ResizableYBox>
      </QueryContainerStyled>
    </>
  );
}
