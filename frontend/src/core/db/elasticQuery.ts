import type { FilterOperatorOption } from '@/core/constants';
import type { FilterType } from '@/types';
import type { NoSQLFieldInfo } from '@/api/nosql/types';

/** Conditions of the filter builder. "matches" analyzes the text like a search box; the rest compare exact values. */
export const ElasticFilterConditions: FilterOperatorOption[] = [
  { value: 'MATCH', label: 'matches', requiresValue: true },
  { value: '=', label: '=', requiresValue: true },
  { value: '!=', label: '!=', requiresValue: true },
  { value: '>', label: '>', requiresValue: true },
  { value: '>=', label: '>=', requiresValue: true },
  { value: '<', label: '<', requiresValue: true },
  { value: '<=', label: '<=', requiresValue: true },
  { value: 'CONTAINS', label: 'contains', requiresValue: true },
  { value: 'STARTS', label: 'starts with', requiresValue: true },
  { value: 'IN', label: 'in (a, b, c)', requiresValue: true },
  { value: 'NOT IN', label: 'not in (a, b, c)', requiresValue: true },
  { value: 'EXISTS', label: 'exists', requiresValue: false },
  { value: 'NOT EXISTS', label: 'does not exist', requiresValue: false }
];

type Query = Record<string, unknown>;

const not = (query: Query): Query => ({ bool: { must_not: [query] } });
const escapeWildcard = (text: string): string => text.replace(/[*?\\]/g, '\\$&');
const list = (raw: string): string[] =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

const isText = (types: string[] | undefined): boolean => !!types?.includes('text');

/**
 * The field that holds a value whole. A text field is split into words, so comparing and sorting use its keyword
 * subfield (`title.keyword`); undefined when the mapping has none.
 */
export function exactField(field: string, fields: NoSQLFieldInfo[]): string | undefined {
  const info = fields.find((f) => f.name === field);
  if (!isText(info?.types)) return field;
  return fields.find((f) => f.name.startsWith(`${field}.`) && f.types.includes('keyword'))?.name;
}

/** A field that takes part in a list's order: everything except text without a keyword subfield, and containers. */
export function sortField(field: string, fields: NoSQLFieldInfo[]): string {
  return exactField(field, fields) ?? field;
}

function condition(filter: FilterType, fields: NoSQLFieldInfo[]): Query | null {
  const field = filter.column;
  if (!field) return null;
  if (filter.operator === 'EXISTS') return { exists: { field } };
  if (filter.operator === 'NOT EXISTS') return not({ exists: { field } });

  const raw = String(filter.value ?? '').trim();
  if (raw === '') return null;

  const exact = exactField(field, fields);
  const term = (value: string): Query =>
    exact ? { term: { [exact]: { value } } } : { match_phrase: { [field]: value } };
  const target = exact ?? field;

  switch (filter.operator) {
    case 'MATCH':
      return { match: { [field]: raw } };
    case '=':
      return term(raw);
    case '!=':
      return not(term(raw));
    case '>':
      return { range: { [target]: { gt: raw } } };
    case '>=':
      return { range: { [target]: { gte: raw } } };
    case '<':
      return { range: { [target]: { lt: raw } } };
    case '<=':
      return { range: { [target]: { lte: raw } } };
    case 'CONTAINS':
      return { wildcard: { [target]: { value: `*${escapeWildcard(raw)}*` } } };
    case 'STARTS':
      return { prefix: { [target]: { value: raw } } };
    case 'IN':
    case 'NOT IN': {
      const any = { bool: { should: list(raw).map(term), minimum_should_match: 1 } };
      return filter.operator === 'IN' ? any : not(any);
    }
    default:
      return null;
  }
}

/**
 * The builder's rows as a bool query (text). AND binds tighter than OR, like SQL. "matches" goes in `must` because it
 * ranks the result; every other condition goes in `filter`, which the cluster can cache. No rows gives an empty string.
 */
export function buildElasticFilter(filters: FilterType[], fields: NoSQLFieldInfo[]): string {
  const groups: { must: Query[]; filter: Query[] }[] = [{ must: [], filter: [] }];
  const rows = filters.filter((f) => f.isActive);

  rows.forEach((row, i) => {
    const cond = condition(row, fields);
    if (cond) groups[groups.length - 1][row.operator === 'MATCH' ? 'must' : 'filter'].push(cond);
    if (row.next === 'OR' && i < rows.length - 1) groups.push({ must: [], filter: [] });
  });

  const parts = groups
    .filter((g) => g.must.length + g.filter.length > 0)
    .map((g) => ({
      bool: { ...(g.must.length ? { must: g.must } : {}), ...(g.filter.length ? { filter: g.filter } : {}) }
    }));

  if (parts.length === 0) return '';
  return JSON.stringify(parts.length === 1 ? parts[0] : { bool: { should: parts, minimum_should_match: 1 } });
}

/** The filter bar's text as a query: JSON is Query DSL, anything else is Lucene syntax, as the server reads it. */
export function elasticQueryOf(filter: string): Query {
  const text = filter.trim();
  if (!text || text === '*') return { match_all: {} };
  if (!text.startsWith('{')) return { query_string: { query: text } };
  const doc = JSON.parse(text) as Query;
  if (Object.keys(doc).length === 0) return { match_all: {} };
  return doc.query && typeof doc.query === 'object' ? (doc.query as Query) : doc;
}

/** An item's document id. Behind an alias or routing the item id is `index, _id, routing` joined by a control character. */
export const elasticDocId = (itemId: string): string => itemId.split('\x1f')[1] ?? itemId;

/** The document's own address: its index, and its routing when it has one. */
export function elasticDocPath(containerId: string, itemId: string): string {
  const [index, id, routing] = itemId.includes('\x1f') ? itemId.split('\x1f') : [containerId, itemId, ''];
  const path = `/${encodeURIComponent(index)}/_doc/${encodeURIComponent(id)}`;
  return routing ? `${path}?routing=${encodeURIComponent(routing)}` : path;
}

const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** A curl command for a request. Credentials are left for the reader to add: a copied command must not carry them. */
export function toCurl(uri: string, method: string, path: string, body?: unknown): string {
  const lines = [`curl -X ${method} ${quote(uri.replace(/\/+$/, '') + path)}`];
  if (body !== undefined) {
    lines.push(`-H 'Content-Type: application/json'`, `-d ${quote(JSON.stringify(body))}`);
  }
  return lines.join(' \\\n  ');
}
