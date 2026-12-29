import { elasticRequest, type ElasticConsoleResponse } from '@/core/db/elasticRequest';
import { tools } from '@/core/utils/tools';

type Doc = Record<string, unknown>;
type SqlBody = {
  columns?: { name: string }[];
  rows?: unknown[][];
  schema?: { name: string; alias?: string }[];
  datarows?: unknown[][];
  cursor?: string;
};

export const ELASTIC_SQL_PAGE = 1000;
const MAX_SHORT_PAGES = 10;
const REQUEST_LINE = /^\s*(GET|POST|PUT|DELETE|HEAD|PATCH)\s+\S+/;
const SQL = /^\s*(select|show|describe|desc|explain)\b/i;

export const isElasticSql = (text: string): boolean => SQL.test(text);

/** What the editor sends: requests as typed, or a SQL statement wrapped in a request to the cluster's SQL module. */
export function elasticConsoleInput(text: string, isOpenSearch: boolean): string {
  if (!isElasticSql(text)) return text;

  const typed = text.trim().replace(/;\s*$/, '');
  // OpenSearch wants a pattern after SHOW TABLES.
  const query = isOpenSearch && /^show\s+tables$/i.test(typed) ? "SHOW TABLES LIKE '%'" : typed;
  const path = isOpenSearch ? '/_plugins/_sql' : '/_sql?format=json';
  return `POST ${path}\n${JSON.stringify({ query, fetch_size: ELASTIC_SQL_PAGE })}`;
}

// A string, or a whole number token; strings are matched so that digits inside them are left alone.
const TOKEN = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** Numbers that a JavaScript number would print differently (a long id, 1.10) are replaced by `keep`. */
const guardNumbers = (text: string, keep: (n: string) => string): string =>
  text.replace(TOKEN, (t) => (t.startsWith('"') || String(Number(t)) === t ? t : keep(t)));

/** JSON.parse that keeps such a number as text, so an id is never shown rounded. */
export const parseElasticJson = (text: string): unknown => JSON.parse(guardNumbers(text, (n) => `"${n}"`));

/** Indents JSON without changing any number. Throws on anything else. */
export const indentElasticJson = (text: string): string =>
  JSON.stringify(JSON.parse(guardNumbers(text, (n) => `"\\u0000${n}"`)), null, 2).replace(/"\\u0000([^"]*)"/g, '$1');

const named = (names: string[], rows: unknown[][]): Doc[] => {
  // A name can repeat (SELECT a, a); a repeated one gets its position so no value hides another.
  const unique = names.map((name, i) => (names.indexOf(name) === i ? name : `${name} (${i + 1})`));
  return rows.map((row) => Object.fromEntries(unique.map((name, i) => [name, row[i]])));
};

/** The rows of an answer: hits, a SQL result or a `_cat` list. Undefined when it has no rows to show. */
export function elasticRows(body: string): Doc[] | undefined {
  let answer: unknown;
  try {
    answer = parseElasticJson(body);
  } catch {
    return undefined;
  }

  if (Array.isArray(answer)) return answer as Doc[];
  if (!answer || typeof answer !== 'object') return undefined;

  const sql = answer as SqlBody;
  if (Array.isArray(sql.columns)) {
    return named(
      sql.columns.map((c) => c.name),
      sql.rows ?? []
    );
  }
  if (Array.isArray(sql.schema)) {
    return named(
      sql.schema.map((c) => c.alias ?? c.name),
      sql.datarows ?? []
    );
  }

  const hits = (answer as { hits?: { hits?: { _id: string; _index: string; _source?: Doc; fields?: Doc }[] } }).hits
    ?.hits;
  if (!Array.isArray(hits)) return undefined;
  const manyIndices = new Set(hits.map((h) => h._index)).size > 1;
  return hits.map((h) => ({ _id: h._id, ...(manyIndices ? { _index: h._index } : {}), ...h.fields, ...h._source }));
}

/** A grouped query can answer a short page and still give a cursor (always on 7.x): read on until it is really over. */
export async function readSqlPages(
  connectionId: number,
  answer: ElasticConsoleResponse
): Promise<ElasticConsoleResponse> {
  const body = parseElasticJson(answer.body) as SqlBody;
  if (!body.cursor || !body.rows) return answer;

  for (let page = 0; page < MAX_SHORT_PAGES && body.cursor && body.rows.length < ELASTIC_SQL_PAGE; page++) {
    const next: SqlBody | undefined = await elasticRequest<SqlBody>(connectionId, 'POST', '/_sql?format=json', {
      cursor: body.cursor
    });
    body.rows = [...body.rows, ...(next?.rows ?? [])];
    body.cursor = next?.cursor;
  }
  if (body.cursor) {
    // Nothing reads further, so the cursor is given back at once.
    void elasticRequest(connectionId, 'POST', '/_sql/close', { cursor: body.cursor }).catch(() => undefined);
  }
  return { ...answer, body: JSON.stringify(body) };
}

/** Indents the JSON bodies of the requests; a body that is not one plain JSON value (NDJSON, a typo) stays as typed. */
export function formatElasticRequests(text: string): string {
  if (isElasticSql(text)) return tools.formatSql(text, 'postgresql');

  const blocks: { head: string; body: string[] }[] = [];
  for (const line of text.split('\n')) {
    if (REQUEST_LINE.test(line) || blocks.length === 0) blocks.push({ head: line, body: [] });
    else blocks[blocks.length - 1].body.push(line);
  }
  return blocks
    .map(({ head, body }) => {
      const raw = body.join('\n').trim();
      if (!raw) return head.trimEnd();
      try {
        return `${head.trimEnd()}\n${indentElasticJson(raw)}`;
      } catch {
        return `${head.trimEnd()}\n${raw}`;
      }
    })
    .join('\n\n')
    .concat('\n');
}

export const hasElasticScript = (text: string): boolean =>
  /"(script|script_fields|script_score|scripted_metric|runtime_mappings)"/.test(text);
