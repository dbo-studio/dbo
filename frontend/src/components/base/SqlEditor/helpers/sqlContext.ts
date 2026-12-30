import { identifierName, tokenizeSql, type SqlToken } from './sqlTokenizer';

/** A table, CTE or subquery that columns can come from. */
export type SqlTableRef = {
  name: string;
  schema?: string;
  alias?: string;
  /** Where it is written. */
  start: number;
  end: number;
  /** The keyword it follows. */
  clause: string;
  /** `f(1)`, `t a(x, y)`: its columns cannot be told from the text. */
  opaque?: boolean;
  /** Set for a subquery in FROM: the query its columns come from. */
  query?: SqlQuery;
};

export type SqlQuery = {
  parent?: SqlQuery;
  tables: SqlTableRef[];
  ctes: Map<string, SqlQuery>;
  /** Column names of the select list; `*` stands for every column of `tables`. */
  outputs: string[];
  /** An output has no name of its own (`a + 1`), so `outputs` is not all of them. */
  hasUnnamed: boolean;
  /** Columns may come from something the reader does not follow (PIVOT, ARRAY JOIN, VALUES). */
  opaque: boolean;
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
  /** Right after the ON of a join. */
  startsJoin: boolean;
  lowercase: boolean;
};

/** Where in a statement a token stands. */
export type SqlFrame = {
  query: SqlQuery;
  /** The first SELECT of a UNION names its columns. */
  first: SqlQuery;
  /** Inside parentheses that hold no query of their own. */
  nested: boolean;
  clause: string;
  expectsTable: boolean;
  output: string | null;
  isNamed: boolean;
  start: number;
};

export type SqlStatement = {
  tokens: SqlToken[];
  /** The frame before each token, and one after the last. */
  frames: SqlFrame[];
};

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
/** Words that follow a table without being its alias. */
const NOT_ALIASES = new Set(
  `ANTI APPLY ARRAY ASOF FINAL FORCE FORMAT GLOBAL IGNORE INDEXED OPTION PARTITION PASTE PIVOT PREWHERE QUALIFY SAMPLE SEMI
  SETTINGS STRAIGHT_JOIN TABLESAMPLE UNPIVOT USE`.split(/\s+/)
);
/** Words that bring columns the reader does not follow. */
const OPAQUE_WORDS = new Set(['APPLY', 'PIVOT', 'UNPIVOT', 'STRAIGHT_JOIN', 'MATCH_RECOGNIZE']);
const SET_OPERATORS = new Set(['UNION', 'INTERSECT', 'EXCEPT']);
/** Reserved words a finished value can end with. */
export const VALUE_WORDS = new Set(['END', 'NULL', 'TRUE', 'FALSE', 'ASC', 'DESC', 'DEFAULT', 'USER', 'ALL']);

const newQuery = (parent?: SqlQuery, ctes = new Map<string, SqlQuery>()): SqlQuery => ({
  parent,
  tables: [],
  ctes,
  outputs: [],
  hasUnnamed: false,
  opaque: false
});
export const isName = (token: SqlToken | undefined): token is SqlToken =>
  token?.kind === 'quoted' || (token?.kind === 'word' && !RESERVED.has(token.text.toUpperCase()));
export const keywordOf = (token: SqlToken | undefined): string =>
  token?.kind === 'word' ? token.text.toUpperCase() : '';

/**
 * Reads the statement around the cursor, including the part after it. Null inside a string, number or comment.
 * `typing` is false for a pointer over finished text: the word there is then read as part of the statement.
 */
export function parseSqlContext(
  sql: string,
  offset: number,
  connectionType?: string,
  typing = true
): SqlContext | null {
  const all = tokenizeSql(sql, connectionType);
  const at = all.find((token) => token.start < offset && offset <= token.end);
  if (at?.kind === 'string' || at?.kind === 'number' || at?.kind === 'comment') return null;

  const isBeingTyped = at?.kind === 'word' || (at?.kind === 'quoted' && (at.open || offset < at.end));
  const current = typing && isBeingTyped ? at : undefined;
  const anchor = current?.start ?? (typing ? offset : (at?.start ?? offset));
  const code = all.filter((token) => token.kind !== 'comment');
  const first = code.findLastIndex((token) => token.text === ';' && token.end <= anchor) + 1;
  const last = code.findIndex((token) => token.text === ';' && token.start >= anchor);
  const tokens = code.slice(first, last < 0 ? undefined : last);
  const next = tokens.findIndex((token) => token.start >= anchor);
  const cursor = next < 0 ? tokens.length : next;

  const snapshot = readStatement(tokens, typing && !current ? cursor : -1, current).frames[cursor];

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
      isWildcard(tokens, cursor - 1));

  let expects: SqlContext['expects'] = 'operator';
  if (!previous) expects = 'statement';
  else if (previousKeyword === 'AS') expects = ['TABLE', 'VIEW'].includes(snapshot.clause) ? 'statement' : 'nothing';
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
    startsJoin: snapshot.clause === 'ON' && previousKeyword === 'ON',
    mayBeAlias: expects === 'operator' && isName(previous),
    lowercase: caseSample?.kind === 'word' && caseSample.text === caseSample.text.toLowerCase()
  };
}

/** `*` as every column, not as a multiplication. */
function isWildcard(tokens: SqlToken[], index: number): boolean {
  const previous = tokens[index - 1];
  return tokens[index]?.text === '*' && (['.', ',', '('].includes(previous?.text) || RESERVED.has(keywordOf(previous)));
}

/**
 * Reads one statement token by token. A cursor between two tokens keeps them apart; `current` is the word still being
 * typed, which is not a name yet.
 */
export function readStatement(tokens: SqlToken[], cursor = -1, current?: SqlToken): SqlStatement {
  /** The token before `index`, unless the cursor stands between the two. */
  const before = (index: number): SqlToken | undefined => (index === cursor ? undefined : tokens[index - 1]);
  const adjacent = (index: number): SqlToken | undefined => (before(index + 1) ? tokens[index + 1] : undefined);
  const nameAt = (index: number): string | undefined => {
    const token = tokens[index];
    return token && token !== current && isName(token) ? identifierName(token) : undefined;
  };
  const aliasAt = (index: number): string | undefined =>
    tokens[index]?.kind === 'word' && NOT_ALIASES.has(tokens[index].text.toUpperCase()) ? undefined : nameAt(index);

  const root = newQuery();
  const newFrame = (query: SqlQuery, start: number): SqlFrame => ({
    query,
    first: query,
    nested: false,
    clause: '',
    expectsTable: false,
    output: null,
    isNamed: false,
    start
  });
  const stack: SqlFrame[] = [newFrame(root, 0)];
  const frames: SqlFrame[] = [];
  let state = stack[0];
  const statement = keywordOf(tokens[0]);

  const endOutput = (frame: SqlFrame): void => {
    if (frame.clause === 'SELECT' && !frame.nested) {
      if (frame.output !== null) frame.query.outputs.push(frame.output);
      if (!frame.isNamed) frame.query.hasUnnamed = true;
    }
    frame.output = null;
    frame.isNamed = false;
  };
  /** The next SELECT of a UNION, or the one that feeds an INSERT, reads other tables. */
  const startSibling = (): void => {
    state.query = newQuery(state.query.parent, state.query.ctes);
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
    const aliasIndex = keywordOf(tokens[i + 1]) === 'AS' ? i + 2 : i + 1;
    const alias = aliasAt(aliasIndex);
    const isCall = state.clause !== 'INTO' && tokens[alias ? aliasIndex + 1 : i + 1]?.text === '(';
    state.query.tables.push({
      name: parts[parts.length - 1],
      schema: parts[parts.length - 2],
      alias,
      start: tokens[index].start,
      end: tokens[i].end,
      clause: state.clause,
      ...(isCall || parts.length > 2 ? { opaque: true } : {})
    });
    state.expectsTable = false;
  };

  for (let i = 0; i <= tokens.length; i++) {
    frames.push({ ...state });
    const token = tokens[i];
    if (!token || token === current) continue;

    const previous = before(i);
    const keyword = previous?.text === '.' ? '' : keywordOf(token);

    if (token.text === '(') {
      const inner = keywordOf(tokens[i + 1]);
      let asIndex = i - 1;
      while (keywordOf(tokens[asIndex]) === 'MATERIALIZED' || keywordOf(tokens[asIndex]) === 'NOT') asIndex--;
      const isBody = keywordOf(tokens[asIndex]) === 'AS';
      const isChange = isBody && ['INSERT', 'UPDATE', 'DELETE', 'VALUES'].includes(inner);
      const isQuery = (inner === 'SELECT' || inner === 'WITH' || isChange) && tokens[i + 1] !== current;
      if (isQuery) {
        const query = newQuery(state.query);
        if (isChange) query.hasUnnamed = true;
        // `name AS (` or `name (a, b) AS (`
        let nameIndex = asIndex - 1;
        if (tokens[nameIndex]?.text === ')')
          nameIndex = tokens.findLastIndex((t, at) => at < asIndex && t.text === '(') - 1;
        const cteName = isBody ? nameAt(nameIndex) : undefined;
        if (cteName) {
          const listed = tokens
            .slice(nameIndex + 1, asIndex)
            .filter(isName)
            .map(identifierName);
          const named = listed.length > 0 ? { ...query, outputs: listed, hasUnnamed: false } : query;
          state.query.ctes.set(cteName, named);
        }
        state = newFrame(query, token.start);
      } else {
        state.isNamed = false;
        // FROM (a JOIN b ON …) reads its tables like FROM does.
        const holdsTables = state.expectsTable && inner !== 'VALUES';
        if (state.expectsTable && !holdsTables) state.query.opaque = true;
        const { query, clause } = state;
        state = { ...newFrame(query, token.start), nested: true, clause, expectsTable: holdsTables };
      }
      stack.push(state);
      continue;
    }

    if (token.text === ')') {
      if (stack.length === 1) continue;
      endOutput(state);
      const closed = stack.pop();
      state = stack[stack.length - 1];
      if (closed && state.expectsTable) {
        if (!closed.nested) {
          const aliasIndex = keywordOf(tokens[i + 1]) === 'AS' ? i + 2 : i + 1;
          const alias = aliasAt(aliasIndex);
          state.query.tables.push({
            name: '',
            alias,
            start: closed.start,
            end: token.end,
            clause: state.clause,
            query: closed.first,
            ...(alias && tokens[aliasIndex + 1]?.text === '(' ? { opaque: true } : {})
          });
        }
        state.expectsTable = false;
      }
      continue;
    }

    if (CLAUSES.has(keyword)) {
      // EXTRACT(year FROM x) and IS DISTINCT FROM x do not start a FROM clause.
      const isOperator =
        keyword === 'FROM' && (state.nested || (keywordOf(previous) === 'DISTINCT' && state.clause !== 'SELECT'));
      if (isOperator) continue;
      // SELECT DISTINCT ON (a)
      if (keyword === 'ON' && keywordOf(previous) === 'DISTINCT') continue;
      if (SET_OPERATORS.has(keyword)) {
        const next = tokens[i + 1]?.text === '(' ? tokens[i + 2] : tokens[i + 1];
        // ClickHouse: SELECT * EXCEPT (a)
        if (keyword === 'EXCEPT' && !['SELECT', 'ALL', 'DISTINCT', 'WITH', 'VALUES'].includes(keywordOf(next)))
          continue;
      }
      endOutput(state);
      if (SET_OPERATORS.has(keyword) || (keyword === 'SELECT' && state.clause === 'INTO' && !state.nested))
        startSibling();
      state.clause = keyword;
      if (keyword === 'JOIN' && keywordOf(previous) === 'ARRAY') {
        state.query.opaque = true;
        state.expectsTable = false;
        continue;
      }
      const isRowLock = keyword === 'UPDATE' && ['FOR', 'KEY', 'ON', 'DO'].includes(keywordOf(previous));
      const isDeleteSource = keyword === 'USING' && statement === 'DELETE' && tokens[i + 1]?.text !== '(';
      state.expectsTable = (TABLE_CLAUSES.has(keyword) && !isRowLock) || isDeleteSource;
      continue;
    }
    if (OPAQUE_WORDS.has(keyword)) state.query.opaque = true;

    if (token.text === ',') {
      endOutput(state);
      state.expectsTable = !state.nested && ['FROM', 'JOIN'].includes(state.clause);
      continue;
    }

    if (state.expectsTable && isName(token) && !['IF', 'ONLY'].includes(keyword) && previous?.text !== '.') {
      addTable(i);
    }

    if (state.clause === 'SELECT') {
      const followsOperator = previous?.kind === 'punct' && !['.', ',', ')', '(', ']'].includes(previous.text);
      if (isWildcard(tokens, i)) {
        state.output = '*';
        state.isNamed = true;
      } else if (isName(token) && !followsOperator) {
        state.output = identifierName(token);
        state.isNamed = true;
      } else if (token.kind === 'punct' && token.text !== '.') {
        state.output = null;
        state.isNamed = false;
      } else if (token.kind !== 'punct' && !['DISTINCT', 'ALL', 'AS'].includes(keyword)) {
        state.isNamed = false;
      }
    }
  }

  return { tokens, frames };
}
