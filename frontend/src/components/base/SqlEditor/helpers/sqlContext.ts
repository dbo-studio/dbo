import { identifierName, tokenizeSql, type SqlToken } from './sqlTokenizer';

/** A table, CTE or subquery that columns can come from. */
export type SqlTableRef = {
  name: string;
  schema?: string;
  alias?: string;
  /** Set for a subquery in FROM: the query its columns come from. */
  query?: SqlQuery;
};

export type SqlQuery = {
  parent?: SqlQuery;
  tables: SqlTableRef[];
  ctes: Map<string, SqlQuery>;
  /** Column names of the select list; `*` stands for every column of `tables`. */
  outputs: string[];
};

export type SqlContext = {
  query: SqlQuery;
  /** The word or quoted name being typed. */
  current?: SqlToken;
  /** `u` for `u.|`. */
  qualifier?: string;
  /** What fits here: a new statement, a table name, a value, or whatever may follow a finished one. */
  expects: 'statement' | 'table' | 'value' | 'operator' | 'nothing';
  /** Right after a table or value, where a short word is usually a new alias. */
  mayBeAlias: boolean;
  lowercase: boolean;
};

type Frame = { query: SqlQuery; nested: boolean; clause: string; expectsTable: boolean; output: string | null };

const CLAUSES = new Set(
  'SELECT FROM JOIN ON USING WHERE BY HAVING SET INTO UPDATE TABLE VIEW VALUES LIMIT OFFSET RETURNING UNION INTERSECT EXCEPT WINDOW'.split(
    ' '
  )
);
const TABLE_CLAUSES = new Set(['FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE']);
const VALUE_CLAUSES = new Set(['SELECT', 'ON', 'USING', 'WHERE', 'BY', 'HAVING', 'SET', 'VALUES', 'RETURNING']);
/** Words that cannot be a bare name, so they never read as a table, an alias or a column. */
export const RESERVED = new Set(
  `ALL ALTER AND ANY AS ASC BETWEEN BY CASE CHECK COLUMN CONSTRAINT CREATE CROSS DEFAULT DELETE DESC DISTINCT DROP ELSE END
  EXCEPT EXISTS FALSE FETCH FOR FOREIGN FROM FULL GRANT GROUP HAVING IN INDEX INNER INSERT INTERSECT INTO IS JOIN LATERAL LEFT
  LIKE ILIKE LIMIT NATURAL NOT NULL OFFSET ON OR ORDER OUTER PRIMARY REFERENCES RETURNING RIGHT SELECT SET SOME TABLE THEN TO
  TRUE UNION UNIQUE UPDATE USER USING VALUES VIEW WHEN WHERE WINDOW WITH`.split(/\s+/)
);
/** Reserved words a finished value can end with. */
const VALUE_WORDS = new Set(['END', 'NULL', 'TRUE', 'FALSE', 'ASC', 'DESC', 'DEFAULT', 'USER', 'ALL']);

const newQuery = (parent?: SqlQuery): SqlQuery => ({ parent, tables: [], ctes: new Map(), outputs: [] });
const isName = (token: SqlToken | undefined): token is SqlToken =>
  token?.kind === 'quoted' || (token?.kind === 'word' && !RESERVED.has(token.text.toUpperCase()));
const keywordOf = (token: SqlToken | undefined): string => (token?.kind === 'word' ? token.text.toUpperCase() : '');

/** Reads the statement around the cursor, including the part after it. Null inside a string, number or comment. */
export function parseSqlContext(sql: string, offset: number, connectionType?: string): SqlContext | null {
  const all = tokenizeSql(sql, connectionType);
  const at = all.find((token) => token.start < offset && offset <= token.end);
  if (at?.kind === 'string' || at?.kind === 'number' || at?.kind === 'comment') return null;

  const current = at?.kind === 'word' || (at?.kind === 'quoted' && (at.open || offset < at.end)) ? at : undefined;
  const anchor = current?.start ?? offset;
  const code = all.filter((token) => token.kind !== 'comment');
  const first = code.findLastIndex((token) => token.text === ';' && token.end <= anchor) + 1;
  const last = code.findIndex((token) => token.text === ';' && token.start >= anchor);
  const tokens = code.slice(first, last < 0 ? undefined : last);
  const next = tokens.findIndex((token) => token.start >= anchor);
  const cursor = next < 0 ? tokens.length : next;

  /** The token before `index`, unless the cursor stands between the two. */
  const before = (index: number): SqlToken | undefined =>
    index === cursor && !current ? undefined : tokens[index - 1];
  const adjacent = (index: number): SqlToken | undefined => (before(index + 1) ? tokens[index + 1] : undefined);
  const nameAt = (index: number): string | undefined => {
    const token = tokens[index];
    return token && token !== current && isName(token) ? identifierName(token) : undefined;
  };

  const root = newQuery();
  const frames: Frame[] = [{ query: root, nested: false, clause: '', expectsTable: false, output: null }];
  let state = frames[0];
  let snapshot: Frame = { ...state };

  const endOutput = (frame: Frame): void => {
    if (frame.clause === 'SELECT' && !frame.nested && frame.output !== null) frame.query.outputs.push(frame.output);
    frame.output = null;
  };

  /** Reads `schema.table alias` starting at `index`. */
  const addTable = (index: number): void => {
    const parts: string[] = [];
    let i = index;
    for (;;) {
      const token = tokens[i];
      if (!token || token === current || (token.kind !== 'word' && token.kind !== 'quoted')) return;
      parts.push(identifierName(token));
      if (adjacent(i)?.text !== '.') break;
      if (!adjacent(i + 1)) return;
      i += 2;
    }
    const alias = nameAt(keywordOf(tokens[i + 1]) === 'AS' ? i + 2 : i + 1);
    state.query.tables.push({ name: parts[parts.length - 1], schema: parts[parts.length - 2], alias });
    state.expectsTable = false;
  };

  for (let i = 0; i <= tokens.length; i++) {
    if (i === cursor) snapshot = { ...state };
    const token = tokens[i];
    if (!token || token === current) continue;

    const previous = before(i);
    const keyword = previous?.text === '.' ? '' : keywordOf(token);

    if (token.text === '(') {
      const inner = keywordOf(tokens[i + 1]);
      const isQuery = (inner === 'SELECT' || inner === 'WITH') && tokens[i + 1] !== current;
      const query = isQuery ? newQuery(state.query) : state.query;
      if (isQuery) {
        let asIndex = i - 1;
        while (keywordOf(tokens[asIndex]) === 'MATERIALIZED' || keywordOf(tokens[asIndex]) === 'NOT') asIndex--;
        const cteName = keywordOf(tokens[asIndex]) === 'AS' ? nameAt(asIndex - 1) : undefined;
        if (cteName) state.query.ctes.set(cteName.toLowerCase(), query);
      }
      state = { query, nested: !isQuery, clause: isQuery ? '' : state.clause, expectsTable: false, output: null };
      frames.push(state);
      continue;
    }

    if (token.text === ')') {
      if (frames.length === 1) continue;
      endOutput(state);
      const closed = frames.pop();
      state = frames[frames.length - 1];
      if (closed && !closed.nested && state.expectsTable) {
        const alias = nameAt(keywordOf(tokens[i + 1]) === 'AS' ? i + 2 : i + 1);
        state.query.tables.push({ name: '', alias, query: closed.query });
        state.expectsTable = false;
      }
      continue;
    }

    if (CLAUSES.has(keyword)) {
      // EXTRACT(year FROM x) and IS DISTINCT FROM x do not start a FROM clause.
      const isOperator =
        keyword === 'FROM' && (state.nested || (keywordOf(previous) === 'DISTINCT' && state.clause !== 'SELECT'));
      if (isOperator) continue;
      endOutput(state);
      state.clause = keyword;
      const isRowLock = keyword === 'UPDATE' && ['FOR', 'KEY', 'ON'].includes(keywordOf(previous));
      state.expectsTable = TABLE_CLAUSES.has(keyword) && !isRowLock;
      continue;
    }

    if (token.text === ',') {
      endOutput(state);
      state.expectsTable = !state.nested && (state.clause === 'FROM' || state.clause === 'JOIN');
      continue;
    }

    if (state.expectsTable && isName(token) && previous?.text !== '.') {
      addTable(i);
    }

    if (state.clause === 'SELECT') {
      const isWildcard = token.text === '*' && (previous?.text === '.' || previous?.text === ',' || !!keywordOf(previous));
      const followsOperator = previous?.kind === 'punct' && !['.', ',', ')', '(', ']'].includes(previous.text);
      if (isWildcard) state.output = '*';
      else if (isName(token) && !followsOperator) state.output = identifierName(token);
      else if (token.kind === 'punct' && token.text !== '.') state.output = null;
    }
  }

  const previous = tokens[cursor - 1];
  const previousKeyword = tokens[cursor - 2]?.text === '.' ? '' : keywordOf(previous);
  const qualified = previous?.text === '.' && previous.end === anchor;
  const owner = tokens[cursor - 2];
  const followsValue =
    !!previous &&
    (previous.kind === 'number' ||
      previous.kind === 'string' ||
      previous.kind === 'quoted' ||
      previous.text === ')' ||
      (previous.kind === 'word' && (!RESERVED.has(previousKeyword) || VALUE_WORDS.has(previousKeyword))) ||
      (previous.text === '*' && !tokens[cursor - 2]?.text.match(/^[\w)]+$/)) ||
      (previous.text === '*' && keywordOf(tokens[cursor - 2]) === 'SELECT'));

  let expects: SqlContext['expects'] = 'operator';
  if (!previous) expects = 'statement';
  else if (previousKeyword === 'AS' && !snapshot.nested && snapshot.clause !== '') expects = 'nothing';
  else if (snapshot.expectsTable) expects = 'table';
  else if (qualified || (VALUE_CLAUSES.has(snapshot.clause) && !followsValue)) expects = 'value';
  // INSERT INTO users (|
  else if (snapshot.clause === 'INTO' && snapshot.nested && !followsValue) expects = 'value';

  const written = tokens.slice(0, cursor).findLast((token) => RESERVED.has(keywordOf(token)));
  const caseSample = written ?? current;

  return {
    query: snapshot.query,
    current,
    qualifier: qualified && (owner?.kind === 'word' || owner?.kind === 'quoted') ? identifierName(owner) : undefined,
    expects,
    mayBeAlias: expects === 'operator' && isName(previous),
    lowercase: caseSample?.kind === 'word' && caseSample.text === caseSample.text.toLowerCase()
  };
}
