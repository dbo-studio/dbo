import { connectionDriver } from '@/core/db/connectionAliases';
import locales from '@/locales';
import { findCte } from './completionService';
import type { EditorMetadata } from './editorMetadata';
import { COMMON_STARTS, NOT_COLUMNS, NOT_TABLES, STATEMENT_STARTS } from './lintWords';
import {
  isName,
  keywordOf,
  readStatement,
  RESERVED,
  VALUE_WORDS,
  type SqlFrame,
  type SqlQuery,
  type SqlTableRef
} from './sqlContext';
import { identifierName, tokenizeSql, type SqlToken } from './sqlTokenizer';
import { same } from './tableStructures';

export type SqlProblem = {
  severity: 'error' | 'warning';
  message: string;
  start: number;
  end: number;
  /** About a name that may still be being typed. */
  isName?: boolean;
  fixes?: Array<{ title: string; text: string; start: number; end: number }>;
};

type Catalog = {
  tables: string[];
  columns: Map<string, string[]>;
  /** The catalog holds every table a bare name can mean, so a name outside it is unknown. */
  isComplete: boolean;
  /** Names the text itself creates or changes; what they hold is not in the catalog. */
  changed: Set<string>;
};

const COLUMN_CLAUSES = new Set(['SELECT', 'WHERE', 'ON', 'BY', 'HAVING', 'SET']);
const QUERY_STARTS = new Set(['SELECT', 'WITH', 'INSERT', 'REPLACE', 'UPDATE', 'DELETE']);
/** After these the statements depend on what ran before them. */
const CONTEXT_CHANGES = new Set(['USE', 'ATTACH', 'DETACH', 'RENAME', 'SET']);

const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

/**
 * Finds mistakes without asking the server. It says nothing about what it cannot read for certain: a missing warning
 * costs less than a wrong one.
 */
export function lintSql(sql: string, metadata: EditorMetadata): SqlProblem[] {
  const driver = connectionDriver(metadata.connectionType) ?? '';
  const statements = splitTokens(tokenizeSql(sql, metadata.connectionType));
  const catalog = readCatalog(metadata, driver, statements);
  const problems: SqlProblem[] = [];

  for (const tokens of statements) {
    const start = keywordOf(tokens[0]);
    // A routine's body holds semicolons, so what follows are its pieces, not statements.
    if (isRoutine(tokens) || start === 'DELIMITER') break;
    if (tokens.some(({ open }) => open) || !isBalanced(tokens)) continue;
    lintStart(tokens, driver, problems);
    if (start === 'INSERT' || start === 'REPLACE') lintInsertCounts(tokens, problems);
    if (QUERY_STARTS.has(start)) lintQuery(tokens, driver, catalog, problems);
  }
  return problems;
}

function splitTokens(tokens: SqlToken[]): SqlToken[][] {
  const statements: SqlToken[][] = [[]];
  for (const token of tokens) {
    if (token.text === ';') statements.push([]);
    else if (token.kind !== 'comment') statements[statements.length - 1].push(token);
  }
  return statements.filter((statement) => statement.length > 0);
}

function isRoutine(tokens: SqlToken[]): boolean {
  const [first] = tokens;
  if (keywordOf(first) !== 'CREATE' && keywordOf(first) !== 'ALTER') return false;
  return tokens
    .slice(1, 12)
    .some((token) => ['PROCEDURE', 'PROC', 'FUNCTION', 'TRIGGER', 'EVENT'].includes(keywordOf(token)));
}

function isBalanced(tokens: SqlToken[]): boolean {
  let depth = 0;
  for (const { text } of tokens) {
    if (text === '(') depth++;
    if (text === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

function readCatalog({ catalog, database, schema }: EditorMetadata, driver: string, statements: SqlToken[][]): Catalog {
  const changed = new Set<string>();
  let isStable = true;
  for (const tokens of statements) {
    const start = keywordOf(tokens[0]);
    if (CONTEXT_CHANGES.has(start)) isStable = false;
    if (start === 'CREATE' || start === 'ALTER' || start === 'DROP') {
      tokens
        .filter((token) => token.kind === 'word' || token.kind === 'quoted')
        .forEach((token) => changed.add(lower(token)));
    }
  }
  // Only here is a bare name looked up in nothing but the listed schema.
  const isWholeScope =
    driver === 'sqlite' ||
    (driver === 'postgresql' && schema === 'public') ||
    (driver === 'sqlserver' && schema === 'dbo') ||
    ((driver === 'mysql' || driver === 'clickhouse') && !!database);

  // SQL Server synonyms come with columns only.
  const names = [...new Set([...catalog.tables, ...catalog.views, ...Object.keys(catalog.columns)])];
  return {
    tables: names,
    columns: new Map(names.map((name) => [name.toLowerCase(), catalog.columns[name] ?? []])),
    isComplete: isStable && isWholeScope && catalog.tables.length > 0,
    changed
  };
}

const lower = (token: SqlToken): string => identifierName(token).toLowerCase();

function lintStart(tokens: SqlToken[], driver: string, problems: SqlProblem[]): void {
  const [first] = tokens;
  if (first.kind !== 'word' || first.text.startsWith('@') || STATEMENT_STARTS.has(first.text.toUpperCase())) return;
  // `label: BEGIN`
  if (tokens[1]?.text === ':') return;
  const meant = nearest(first.text, COMMON_STARTS);
  // SQL Server runs a stored procedure by its bare name.
  if (driver === 'sqlserver' && !meant) return;
  const { start, end } = first;
  const text = first.text === first.text.toLowerCase() ? meant?.toLowerCase() : meant;
  problems.push({
    severity: 'error',
    message: fill(locales.sql_lint_statement, { name: first.text }),
    start,
    end,
    isName: true,
    fixes: text ? [{ title: fill(locales.sql_lint_change_to, { name: text }), text, start, end }] : undefined
  });
}

/** INSERT INTO t (a, b) VALUES (1, 2), (3, 4) */
function lintInsertCounts(tokens: SqlToken[], problems: SqlProblem[]): void {
  const values = tokens.findIndex((token) => keywordOf(token) === 'VALUES');
  const open = tokens.findIndex(({ text }) => text === '(');
  if (values < 0 || open < 0 || open > values) return;
  const names = readList(tokens, open);
  // The list must stand right before VALUES and hold nothing but names.
  if (names.close !== values - 1 || tokens.slice(open + 1, names.close).some((t) => !isColumnListToken(t))) return;

  for (let at = values + 1; tokens[at]?.text === '(';) {
    const row = readList(tokens, at);
    if (row.count !== names.count) {
      problems.push({
        severity: 'error',
        message: fill(locales.sql_lint_insert_count, { columns: String(names.count), values: String(row.count) }),
        start: tokens[at].start,
        end: tokens[row.close].end
      });
    }
    if (tokens[row.close + 1]?.text !== ',') return;
    at = row.close + 2;
  }
}

const isColumnListToken = (token: SqlToken): boolean =>
  token.kind === 'word' || token.kind === 'quoted' || token.text === ',' || token.text === '.';

/** Counts the items between the parenthesis at `open` and its partner. */
function readList(tokens: SqlToken[], open: number): { count: number; close: number } {
  let depth = 0;
  let commas = 0;
  let close = open;
  for (let i = open; i < tokens.length; i++) {
    const { text } = tokens[i];
    if (text === '(' || text === '[' || text === '{') depth++;
    else if ((text === ')' || text === ']' || text === '}') && --depth === 0) {
      close = i;
      break;
    } else if (text === ',' && depth === 1) commas++;
  }
  return { count: close === open + 1 ? 0 : commas + 1, close };
}

function lintQuery(tokens: SqlToken[], driver: string, catalog: Catalog, problems: SqlProblem[]): void {
  const { frames } = readStatement(tokens);
  const queries = [...new Set(frames.map(({ query }) => query))];
  const start = keywordOf(tokens[0]);

  lintNull(tokens, frames, problems);
  lintJoins(tokens, frames, driver, problems);
  if (start === 'UPDATE' || start === 'DELETE') lintWholeTable(tokens, problems);

  const refs = queries.flatMap((query) => query.tables.map((ref) => ({ ref, query })));
  const aliases = new Set(refs.flatMap(({ ref }) => ref.alias?.toLowerCase() ?? []));
  const isInsert = start === 'INSERT' || start === 'REPLACE';

  /** What a table offers; undefined when that is not known for certain. */
  const columnsOf = (ref: SqlTableRef, scope: SqlQuery, seen: SqlQuery[] = []): string[] | undefined => {
    if (ref.opaque) return undefined;
    const query = ref.query ?? (ref.schema ? undefined : findCte(scope, ref.name));
    if (query) {
      if (query.hasUnnamed || seen.includes(query)) return undefined;
      const names: string[] = [];
      for (const output of query.outputs) {
        if (output !== '*') {
          names.push(output);
          continue;
        }
        if (query.opaque || query.tables.length === 0) return undefined;
        for (const table of query.tables) {
          const columns = columnsOf(table, query, [...seen, query]);
          if (!columns) return undefined;
          names.push(...columns);
        }
      }
      return names;
    }
    const name = ref.name.toLowerCase();
    if (ref.schema || !catalog.isComplete || catalog.changed.has(name)) return undefined;
    const columns = catalog.columns.get(name);
    return columns?.length ? columns : undefined;
  };

  for (const { ref, query } of refs) {
    const name = ref.name.toLowerCase();
    // SELECT … INTO creates its table; `UPDATE o … FROM orders o` and `DELETE FROM o USING orders o` name an alias.
    const isUnclear =
      !catalog.isComplete ||
      ref.query ||
      ref.schema ||
      ref.opaque ||
      (ref.clause === 'INTO' && !isInsert) ||
      findCte(query, ref.name) ||
      catalog.changed.has(name) ||
      catalog.columns.has(name) ||
      aliases.has(name) ||
      NOT_TABLES.has(name.toUpperCase()) ||
      ['dual', 'outfile', 'dumpfile'].includes(name) ||
      /^(?:pg_|pragma_|sqlite_|sys|@)/.test(name) ||
      // #temp
      sharesWord(tokens, ref.start);
    if (isUnclear) continue;
    problems.push({
      severity: 'warning',
      message: fill(locales.sql_lint_table, { name: ref.name }),
      start: ref.start,
      end: ref.end,
      isName: true,
      fixes: changeTo(nearest(ref.name, catalog.tables), ref)
    });
  }

  lintColumns(tokens, frames, driver, { catalog, columnsOf, isInsert }, problems);
}

/** `#name` and `$name` are one word to the engine, though not to the tokenizer. */
function sharesWord(tokens: SqlToken[], start: number): boolean {
  const index = tokens.findIndex((token) => token.start === start);
  const previous = tokens[index - 1];
  return previous?.end === start && ['#', '@', '$', ':'].includes(previous.text);
}

function lintNull(tokens: SqlToken[], frames: SqlFrame[], problems: SqlProblem[]): void {
  tokens.forEach((token, i) => {
    if (keywordOf(token) !== 'NULL' || !['WHERE', 'ON', 'HAVING'].includes(frames[i].clause)) return;
    let from = i;
    while (/^[<>=!]$/.test(tokens[from - 1]?.text ?? '')) from--;
    const operator = tokens
      .slice(from, i)
      .map(({ text }) => text)
      .join('');
    if (!['=', '==', '!=', '<>'].includes(operator)) return;
    // f(name = NULL) can be a named argument.
    if (frames[i].nested && tokens[from - 2]?.text === '(' && isName(tokens[from - 3])) return;
    const isEqual = operator[0] === '=';
    const words = isEqual ? 'IS NULL' : 'IS NOT NULL';
    const text = token.text === 'null' ? words.toLowerCase() : words;
    const { start } = tokens[from];
    problems.push({
      severity: 'warning',
      message: fill(locales.sql_lint_null, { operator, words }),
      start,
      end: token.end,
      fixes: [
        {
          title: fill(locales.sql_lint_change_to, { name: text }),
          text: tokens[from - 1]?.end === start ? ` ${text}` : text,
          start,
          end: token.end
        }
      ]
    });
  });
}

function lintJoins(tokens: SqlToken[], frames: SqlFrame[], driver: string, problems: SqlProblem[]): void {
  type Group = { query: SqlQuery; start: number; joins: number[]; conditions: number[] };
  const groups: Group[] = [];
  tokens.forEach((token, i) => {
    const keyword = tokens[i - 1]?.text === '.' ? '' : keywordOf(token);
    if (!['JOIN', 'ON', 'USING'].includes(keyword)) return;
    const { query, start } = frames[i];
    let group = groups.find((item) => item.query === query && item.start === start);
    if (!group) groups.push((group = { query, start, joins: [], conditions: [] }));
    if (keyword !== 'JOIN') {
      if (['JOIN', 'ON', 'USING'].includes(frames[i].clause)) group.conditions.push(i);
      return;
    }
    let kind = i - 1;
    while (['LEFT', 'RIGHT', 'FULL', 'INNER', 'OUTER'].includes(keywordOf(tokens[kind]))) kind--;
    if (!['CROSS', 'NATURAL', 'ARRAY', 'PASTE', 'FOR'].includes(keywordOf(tokens[kind]))) group.joins.push(i);
  });

  // MySQL and SQLite let WHERE hold the condition.
  const mayUseWhere = driver === 'mysql' || driver === 'sqlite';
  for (const { query, joins, conditions } of groups) {
    if (joins.length <= conditions.length) continue;
    if (mayUseWhere && frames.some((frame) => frame.query === query && frame.clause === 'WHERE')) continue;
    const bare = joins.find((join, at) => !conditions.some((i) => i > join && i < (joins[at + 1] ?? Infinity)));
    const index = bare ?? joins[joins.length - 1];
    // Still being written: no table yet.
    if (!query.tables.some((ref) => ref.clause === 'JOIN' && ref.start > tokens[index].start)) continue;
    problems.push({
      severity: 'warning',
      message: locales.sql_lint_join,
      start: tokens[index].start,
      end: tokens[index].end
    });
  }
}

function lintWholeTable(tokens: SqlToken[], problems: SqlProblem[]): void {
  const [first] = tokens;
  const isDelete = keywordOf(first) === 'DELETE';
  let depth = 0;
  const top = tokens.filter(({ text }) => {
    if (text === ')') depth--;
    const isTop = depth === 0;
    if (text === '(') depth++;
    return isTop;
  });
  const words = new Set(top.map(keywordOf));
  if (['WHERE', 'JOIN', 'LIMIT', 'TOP', 'USING'].some((word) => words.has(word))) return;
  if (isDelete ? !words.has('FROM') || top.length < 3 : !words.has('SET') || words.has('FROM')) return;
  problems.push({
    severity: 'warning',
    message: isDelete ? locales.sql_lint_delete_all : locales.sql_lint_update_all,
    start: first.start,
    end: first.end
  });
}

type Names = {
  catalog: Catalog;
  columnsOf: (ref: SqlTableRef, scope: SqlQuery) => string[] | undefined;
  isInsert: boolean;
};

function lintColumns(
  tokens: SqlToken[],
  frames: SqlFrame[],
  driver: string,
  { catalog, columnsOf, isInsert }: Names,
  problems: SqlProblem[]
): void {
  const isClickHouse = driver === 'clickhouse';
  const hasLambda =
    isClickHouse &&
    tokens.some(({ text, end }, i) => text === '-' && tokens[i + 1]?.text === '>' && tokens[i + 1].start === end);
  const outputs = new Set(frames.flatMap(({ query }) => query.outputs).map((name) => name.toLowerCase()));
  // `total * 2 AS twice` and `total * 2 twice`: some engines accept such a name outside ORDER BY too.
  const aliases = new Set(
    tokens.flatMap((token, i) => {
      const previous = tokens[i - 1];
      const isNew =
        keywordOf(previous) === 'AS' || (frames[i].clause === 'SELECT' && !!previous && !opensValue(previous));
      return isNew && previous?.text !== '.' && isName(token) ? [lower(token)] : [];
    })
  );
  const shared = new Set(
    tokens.flatMap((token, i) => (frames[i].clause === 'USING' && isName(token) ? [lower(token)] : []))
  );
  const isNatural = tokens.some((token) => keywordOf(token) === 'NATURAL');
  // What follows ON CONFLICT and ON DUPLICATE KEY sees the row that was there and the new one.
  const conflict = tokens.findIndex((token, i) => {
    const next = keywordOf(tokens[i + 1]);
    return isInsert && keywordOf(token) === 'ON' && (next === 'CONFLICT' || next === 'DUPLICATE');
  });
  const end = conflict < 0 ? tokens.length : conflict;

  type Source = { ref: SqlTableRef; columns: string[] | undefined };
  const sources = new Map<SqlQuery, Source[]>();
  const sourcesOf = (query: SqlQuery): Source[] => {
    let found = sources.get(query);
    if (!found) {
      const aliases = query.tables.map(({ alias }) => alias?.toLowerCase());
      found = query.tables
        // `UPDATE o SET … FROM orders o` names one table twice.
        .filter(
          (ref) =>
            ref.alias ||
            !(ref.clause === 'UPDATE' || ref.clause === 'FROM') ||
            !aliases.includes(ref.name.toLowerCase())
        )
        .map((ref) => ({ ref, columns: columnsOf(ref, query) }));
      sources.set(query, found);
    }
    return found;
  };

  for (let i = 0; i < end; i++) {
    const token = tokens[i];
    const { query, clause } = frames[i];
    const previous = tokens[i - 1];
    const next = tokens[i + 1];
    if (!isName(token) || next?.text === '(' || sharesWord(tokens, token.start) || token.text.startsWith('@')) continue;
    // Double quotes hold a string in MySQL, and in SQLite when no column has the name.
    if (token.text.startsWith('"') && driver !== 'postgresql' && driver !== 'sqlserver') continue;

    const name = lower(token);
    if (clause === 'INTO' && frames[i].nested && isInsert) {
      const target = query.tables.find((ref) => ref.clause === 'INTO');
      const columns = target && columnsOf(target, query);
      const isListed = [',', '('].includes(previous?.text) && [',', ')'].includes(next?.text);
      if (target && columns && isListed && !columns.some((column) => same(column, name))) {
        problems.push(unknownColumn(token, target.name, columns));
      }
      continue;
    }
    if (!COLUMN_CLAUSES.has(clause)) continue;

    const chain: SqlQuery[] = [];
    for (let scope: SqlQuery | undefined = query; scope; scope = scope.parent) chain.push(scope);
    if (chain.some(({ opaque }) => opaque) || query.tables.length === 0) continue;
    const visible = chain.flatMap(sourcesOf);

    if (previous?.text === '.') {
      const owner = tokens[i - 2];
      if (!owner || !isName(owner) || tokens[i - 3]?.text === '.' || next?.text === '.') continue;
      const table = visible.find(({ ref }) => same(ref.alias ?? ref.name, identifierName(owner)));
      if (table?.columns && !table.columns.some((column) => same(column, name)) && !isAddedByEngine(token)) {
        problems.push(unknownColumn(token, table.ref.name || identifierName(owner), table.columns));
      }
      continue;
    }

    if (next?.text === '.') {
      const isKnown =
        visible.some(({ ref }) => same(ref.alias ?? ref.name, name)) ||
        visible.some(({ columns }) => columns?.some((column) => same(column, name))) ||
        NOT_TABLES.has(name.toUpperCase());
      // a.b.c names a schema or a field first, `s.f(x)` a function; ClickHouse has columns with dots.
      const isPlain = tokens[i + 3]?.text !== '.' && tokens[i + 3]?.text !== '(';
      const isRead = visible.every(({ ref, columns }) => columns || (!ref.opaque && !ref.schema));
      if (isKnown || !isPlain || !isRead || isClickHouse || clause === 'SET') continue;
      const names = visible.flatMap(({ ref }) => ref.alias ?? (ref.name || []));
      problems.push({
        severity: 'warning',
        message: fill(locales.sql_lint_alias, { name: identifierName(token) }),
        start: token.start,
        end: token.end,
        isName: true,
        fixes: changeTo(nearest(name, names), token)
      });
      continue;
    }

    if (hasLambda || !standsAlone(previous, next) || isAddedByEngine(token)) continue;
    if (visible.some(({ ref, columns }) => !columns || same(ref.alias ?? ref.name, name))) continue;
    const owners = sourcesOf(query).filter(({ columns }) => columns?.some((column) => same(column, name)));
    const isFound = visible.some(({ columns }) => columns?.some((column) => same(column, name)));

    if (!isFound && !(clause === 'BY' ? outputs : aliases).has(name)) {
      const columns = visible.flatMap((source) => source.columns ?? []);
      problems.push(unknownColumn(token, undefined, columns));
    } else if (
      owners.length > 1 &&
      !isClickHouse &&
      !isNatural &&
      !shared.has(name) &&
      !isInsert &&
      // ORDER BY and GROUP BY can mean the output of that name; SET names the changed table's column.
      ['SELECT', 'WHERE', 'ON'].includes(clause)
    ) {
      const { start, end: to } = token;
      problems.push({
        severity: 'warning',
        message: fill(locales.sql_lint_ambiguous, { name: identifierName(token) }),
        start,
        end: to,
        isName: true,
        fixes: owners.map(({ ref }) => {
          const text = `${ref.alias ?? ref.name}.${token.text}`;
          return { title: fill(locales.sql_lint_change_to, { name: text }), text, start, end: to };
        })
      });
    }
  }

  function unknownColumn(token: SqlToken, table: string | undefined, columns: string[]): SqlProblem {
    const name = identifierName(token);
    return {
      severity: 'warning',
      message: table ? fill(locales.sql_lint_column, { name, table }) : fill(locales.sql_lint_column_nowhere, { name }),
      start: token.start,
      end: token.end,
      isName: true,
      fixes: changeTo(nearest(name, columns), token)
    };
  }

  function isAddedByEngine(token: SqlToken): boolean {
    return token.kind === 'word' && (NOT_COLUMNS.has(token.text.toUpperCase()) || catalog.changed.has(lower(token)));
  }
}

const isKeyword = (token: SqlToken): boolean => token.kind === 'word' && RESERVED.has(token.text.toUpperCase());

/** After this token a value begins, not a name for the one before it. */
function opensValue(token: SqlToken): boolean {
  if (token.kind === 'punct') return !['.', ':', ')', ']', '{'].includes(token.text);
  return isKeyword(token) && !VALUE_WORDS.has(token.text.toUpperCase());
}

/** Between operators, commas or keywords; next to another word it may be part of a longer phrase. */
function standsAlone(previous: SqlToken | undefined, next: SqlToken | undefined): boolean {
  const closes = !next || (next.kind === 'punct' ? ![':', '[', '{', '.'].includes(next.text) : isKeyword(next));
  // `name => value` is a named argument.
  return !!previous && opensValue(previous) && closes && keywordOf(previous) !== 'AS';
}

function changeTo(name: string | undefined, { start, end }: { start: number; end: number }): SqlProblem['fixes'] {
  // A name that needs quotes is left to the suggestion list.
  if (!name || !/^[a-z_]\w*$/i.test(name)) return undefined;
  return [{ title: fill(locales.sql_lint_change_to, { name }), text: name, start, end }];
}

/** The one candidate a slip or two away. */
function nearest(name: string, candidates: string[]): string | undefined {
  const limit = name.length < 5 ? 1 : 2;
  let best = limit + 1;
  let found: string | undefined;
  for (const candidate of new Set(candidates)) {
    if (Math.abs(candidate.length - name.length) > limit) continue;
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (distance < best) {
      best = distance;
      found = candidate;
    } else if (distance === best) {
      found = undefined;
    }
  }
  return found;
}

/** Letters to add, drop, replace or swap to turn one word into the other. */
function editDistance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const isSame = a[i - 1] === b[j - 1];
      row.push(Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + (isSame ? 0 : 1)));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1);
    }
    rows.push(row);
  }
  return rows[a.length][b.length];
}
