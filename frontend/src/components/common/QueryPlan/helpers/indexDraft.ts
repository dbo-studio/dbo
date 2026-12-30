import { identifierName, tokenizeSql } from '@/components/base/SqlEditor/helpers/sqlTokenizer';
import type { MissingIndex, PlanNode, QueryPlan } from '@/types';

const PLAIN_NAME = /^[A-Za-z_]\w*$/;
/**
 * `o.total > 500`, `(status)::text = 'open'::text`: a column against a fixed value. SQL Server may have put `[@1]` in the
 * place of that value.
 */
const COMPARISON =
  /^\(*(?:[`"]?\w+[`"]?\.)*[`"]?(\w+)[`"]?\)*(?:::[\w ]+?)?\)*\s*(=|<=|>=|<|>)\s*\(*\s*(?:'(?:[^']|'')*'|-?\d[\d.]*|(?:CONVERT_IMPLICIT\([\w(), ]+)?\[@\d+\](?:,\d+)?)(?:\)|::[\w ]+)*$/;
const MAX_COLUMNS = 3;

/**
 * The table's real name. MySQL and SQLite name a step after the alias, so it is looked up in the query. Undefined when
 * the query gives that alias to different tables.
 */
export function tableOf(node: PlanNode, plan: QueryPlan): string | undefined {
  const name = node.table;
  if (!name) return undefined;
  const tokens = tokenizeSql(plan.query, plan.engine).filter(({ kind }) => kind !== 'comment');
  const tables = new Set<string>();
  tokens.forEach((token, index) => {
    if (token.kind !== 'word' && token.kind !== 'quoted') return;
    if (identifierName(token).toLowerCase() !== name.toLowerCase()) return;
    const at = tokens[index - 1]?.text.toLowerCase() === 'as' ? index - 2 : index - 1;
    const isTable = /^(?:from|join|update|into|,|\.)$/i.test(tokens[at - 1]?.text ?? '');
    if (isTable && (tokens[at].kind === 'word' || tokens[at].kind === 'quoted')) tables.add(identifierName(tokens[at]));
  });
  if (tables.size > 1) return undefined;
  return [...tables][0] ?? name;
}

/** An index for a filter that only compares columns with fixed values. Anything harder to read gets no draft. */
export function indexForFilter(node: PlanNode, plan: QueryPlan): string | undefined {
  const table = tableOf(node, plan);
  if (!node.filter || !table || !PLAIN_NAME.test(table)) return undefined;
  // A quoted value could itself hold the word this splits on.
  if (/\bor\b|'[^']*\band\b[^']*'/i.test(node.filter)) return undefined;

  const conditions = node.filter.split(/\s+and\s+/i).filter((part) => !/is not null\)*$/i.test(part));
  const compared = conditions.map((part) => COMPARISON.exec(part.trim()));
  if (compared.length === 0 || compared.some((match) => !match)) return undefined;

  // A range ends the useful part of an index, so the equal ones come first and one range follows.
  const equal = compared.filter((match) => match?.[2] === '=').map((match) => match?.[1] ?? '');
  const range = compared.filter((match) => match?.[2] !== '=').map((match) => match?.[1] ?? '');
  const columns = [...new Set([...equal, ...range.slice(0, 1)])];
  if (columns.length > MAX_COLUMNS) return undefined;
  return `CREATE INDEX idx_${table}_${columns.join('_')} ON ${table} (${columns.join(', ')});`;
}

/** The index SQL Server asked for; its names come quoted. */
export function indexForAdvice({ table, columns, include }: MissingIndex): string {
  const name = ['idx', table.split('.').at(-1), ...columns].join('_').replace(/[[\]]/g, '').replace(/\W/g, '_');
  const included = include?.length ? ` INCLUDE (${include.join(', ')})` : '';
  return `CREATE INDEX [${name.slice(0, 120)}] ON ${table} (${columns.join(', ')})${included};`;
}
