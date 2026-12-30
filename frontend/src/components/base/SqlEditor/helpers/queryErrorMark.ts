import { connectionDriver } from '@/core/db/connectionAliases';
import type { QueryErrorAtType, RunQueryResponseType } from '@/api/query/types';
import { identifierName, tokenizeSql, type SqlToken } from './sqlTokenizer';

type Range = { start: number; end: number };

/** A failed run's error, tied to the statement it is about. */
export type QueryErrorMark = Range & {
  message: string;
  /** The statement as it stood when it ran, and where; `start` and `end` count from its beginning. */
  statement: string;
  at: number;
};

/** Ties a failed run to the editor's text. `ranAt` is where in the text the query that ran began. */
export function markQueryError(
  text: string,
  { query, error, errorAt }: Pick<RunQueryResponseType, 'query' | 'error' | 'errorAt'>,
  ranAt: number,
  connectionType?: string
): QueryErrorMark | undefined {
  if (!error || !errorAt) return undefined;
  // The text can change while the query runs.
  const base = text.startsWith(query, ranAt) ? ranAt : text.indexOf(query);
  if (base < 0) return undefined;

  const blamed = blamedRange(query, errorAt, connectionType);
  const statement = splitStatements(text, connectionType).find(({ end }) => end > base + blamed.start);
  // A script sent in one piece can fail without a word on which of its statements did.
  if (!statement || base + blamed.end > statement.end) return undefined;

  return {
    message: errorAt.hint ? `${error}\n${errorAt.hint}` : error,
    statement: text.slice(statement.start, statement.end),
    at: statement.start,
    start: Math.max(base + blamed.start - statement.start, 0),
    end: Math.min(base + blamed.end, statement.end) - statement.start
  };
}

/** Where the marked words are now, or undefined once their statement was edited. */
export function findQueryError(text: string, mark: QueryErrorMark, connectionType?: string): Range | undefined {
  const [nearest] = splitStatements(text, connectionType)
    .filter(({ start, end }) => text.slice(start, end) === mark.statement)
    .sort((a, b) => Math.abs(a.start - mark.at) - Math.abs(b.start - mark.at));
  return nearest && { start: nearest.start + mark.start, end: nearest.start + mark.end };
}

/** Where each statement stands, without its semicolon. Comments before it belong to it; those after it do not.
 * The server cuts a script by the same rules (sqlguard.Split). */
export function splitStatements(text: string, connectionType?: string): Range[] {
  const statements: Range[] = [];
  let open: Range | undefined;
  let from: number | undefined;
  let isInBody = routineBody(connectionType);
  for (const token of tokenizeSql(text, connectionType)) {
    from ??= token.start;
    const inBody = token.kind !== 'comment' && isInBody(token);
    if (token.text === ';' && !inBody) {
      open = undefined;
      from = undefined;
      isInBody = routineBody(connectionType);
    } else if (token.kind === 'comment') {
      continue;
    } else if (open) {
      open.end = token.end;
    } else {
      open = { start: from, end: token.end };
      statements.push(open);
    }
  }
  return statements;
}

const ROUTINES = ['PROCEDURE', 'PROC', 'FUNCTION', 'TRIGGER', 'EVENT', 'PACKAGE'];
const OTHER_OBJECTS = [
  'TABLE',
  'VIEW',
  'INDEX',
  'DATABASE',
  'SCHEMA',
  'TYPE',
  'SEQUENCE',
  'USER',
  'ROLE',
  'DICTIONARY'
];

/** Reads one statement token by token and tells whether it stands inside a routine's `BEGIN … END`. */
function routineBody(connectionType?: string): (token: SqlToken) => boolean {
  const isSqlServer = connectionDriver(connectionType) === 'sqlserver';
  let depth = 0;
  let last: string | undefined;
  let isDdl = false;
  let isRoutine = false;

  return (token) => {
    const before = last;
    const word = token.kind === 'word' ? token.text.toUpperCase() : '';
    last = word || token.text;
    if (before === undefined) isDdl = word === 'CREATE' || word === 'ALTER';
    if (!isDdl || !word || before === '.') return depth > 0;

    if (!isRoutine) {
      isRoutine = ROUTINES.includes(word);
      isDdl = !OTHER_OBJECTS.includes(word);
    } else if (word === 'BEGIN' || (word === 'CASE' && before !== 'END')) {
      depth++;
    } else if (word === 'END') {
      depth = Math.max(depth - 1, 0);
    } else if (before === 'END' && !isSqlServer && ['IF', 'LOOP', 'REPEAT', 'WHILE'].includes(word)) {
      // MySQL's END IF closes a block that is not counted when it opens. T-SQL has none.
      depth++;
    } else if (before === 'BEGIN' && ['TRAN', 'TRANSACTION', 'DISTRIBUTED'].includes(word)) {
      depth--;
    }
    return depth > 0;
  };
}

/** The words the database blames; the whole statement when it does not say, or when it could be several places. */
function blamedRange(query: string, at: QueryErrorAtType, connectionType?: string): Range {
  const tokens = tokenizeSql(query, connectionType).filter(
    ({ kind, start, end }) => kind !== 'comment' && end > at.start && start < at.end
  );
  const last = tokens.at(-1);
  if (!last) return { start: at.start, end: at.end };

  const { offset } = at;
  if (offset !== undefined) {
    const index = tokens.findIndex(({ end }) => end > offset);
    return index < 0 ? { start: last.start, end: last.end } : dottedName(tokens, index);
  }

  const places = at.name ? findName(tokens, at.name) : [];
  const onLine = places.filter(({ start }) => at.line && start >= at.line[0] && start <= at.line[1]);
  if (places.length === 1) return places[0];
  if (onLine.length === 1) return onLine[0];
  return { start: tokens[0].start, end: last.end };
}

/** `orders.nope` is one name, though the database points at its first part. */
function dottedName(tokens: SqlToken[], index: number): Range {
  let end = index;
  while (isName(tokens[end]) && tokens[end + 1]?.text === '.' && isName(tokens[end + 2])) end += 2;
  return { start: tokens[index].start, end: tokens[end].end };
}

/** Everywhere the name stands. Databases add the schema to a name, or drop its table, so its last part also counts. */
function findName(tokens: SqlToken[], name: string): Range[] {
  const parts = name.toLowerCase().split('.');
  const matches = (wanted: string[]): Range[] =>
    tokens.flatMap((token, index) => {
      const found = wanted.every((part, i) => {
        const dot = i === 0 || tokens[index + i * 2 - 1]?.text === '.';
        const at = tokens[index + i * 2];
        return dot && at && nameOf(at) === part;
      });
      return found ? [{ start: token.start, end: tokens[index + (wanted.length - 1) * 2].end }] : [];
    });

  const full = matches(parts);
  return full.length > 0 ? full : matches(parts.slice(-1));
}

function isName(token: SqlToken | undefined): boolean {
  return token?.kind === 'word' || token?.kind === 'quoted';
}

function nameOf(token: SqlToken): string | undefined {
  if (token.kind === 'string') return token.open ? token.text.slice(1).toLowerCase() : undefined;
  return identifierName(token).toLowerCase();
}
