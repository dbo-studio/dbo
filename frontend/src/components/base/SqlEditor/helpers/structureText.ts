import locales from '@/locales';
import type { TableStructure } from '@/types';
import type * as Monaco from 'monaco-editor';
import { same } from './tableStructures';

type StructureColumn = TableStructure['columns'][number];

const MAX_COLUMNS = 30;
const MAX_COMMENT = 400;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A comment is the database's text, not ours: shown as it is, never as Markdown. */
const plain = (text: string): string =>
  oneLine(text)
    .slice(0, MAX_COMMENT)
    .replace(/[\\`*_{}[\]()#+\-.!|<>~&]/g, '\\$&');

const code = (text: string): string => `\`\`\`sql\n${text.replaceAll('```', "'''")}\n\`\`\``;

function columnText({ foreignKeys }: TableStructure, column: StructureColumn): string {
  const parts = [column.dataType];
  if (column.isPrimaryKey) parts.push('PRIMARY KEY');
  else if (column.notNull) parts.push('NOT NULL');
  if (column.default) parts.push(`DEFAULT ${oneLine(column.default)}`);
  (foreignKeys ?? []).forEach((key) => {
    const at = key.columns.findIndex((name) => same(name, column.name));
    if (at >= 0) parts.push(`REFERENCES ${key.refTable}${key.refColumns?.[at] ? ` (${key.refColumns[at]})` : ''}`);
  });
  return parts.join(' ');
}

/** `integer PK`: what fits next to a name in the suggestion list. */
export function columnHint(structure: TableStructure, name: string): string {
  const column = structure.columns.find((item) => same(item.name, name));
  if (!column) return '';
  const isForeign = (structure.foreignKeys ?? []).some((key) => key.columns.some((item) => same(item, name)));
  return [column.dataType, column.isPrimaryKey && 'PK', isForeign && 'FK'].filter(Boolean).join(' ');
}

export function columnDetails(structure: TableStructure, table: string, name: string): Monaco.IMarkdownString | null {
  const column = structure.columns.find((item) => same(item.name, name));
  if (!column) return null;
  const lines = [code(`${table}.${column.name} ${columnText(structure, column)}`)];
  if (column.comment) lines.push(plain(column.comment));
  return { value: lines.join('\n\n') };
}

export function tableDetails(structure: TableStructure, table: string): Monaco.IMarkdownString | null {
  if (structure.columns.length === 0) return null;
  const shown = structure.columns.slice(0, MAX_COLUMNS);
  const width = Math.max(...shown.map(({ name }) => name.length));
  const rows = shown.map((column) => {
    const comment = column.comment ? ` -- ${oneLine(column.comment).slice(0, 80)}` : '';
    return `  ${column.name.padEnd(width)} ${columnText(structure, column)}${comment}`;
  });
  const hidden = structure.columns.length - shown.length;
  if (hidden > 0) rows.push(`  -- ${locales.sql_more_columns.replace('{n}', String(hidden))}`);
  const lines = [code([table, ...rows].join('\n'))];
  if (structure.comment) lines.unshift(plain(structure.comment));
  return { value: lines.join('\n\n') };
}
