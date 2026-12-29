import type { ColumnType, RowType } from '@/types';

export type Doc = Record<string, unknown>;
export type DocTable = { rows: RowType[]; columns: ColumnType[] };

export const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A result worth a grid: a non-empty list of documents. */
export const asDocs = (output: unknown): Doc[] | undefined =>
  Array.isArray(output) && output.length > 0 && output.every(isDoc) ? output : undefined;

const cellOf = (v: unknown): unknown => (isDoc(v) || Array.isArray(v) ? JSON.stringify(v) : v);

export function toTable(docs: Doc[]): DocTable {
  const names = [...new Set(docs.flatMap((d) => Object.keys(d)))];
  const columns = names.map((name): ColumnType => ({
    name,
    type: 'any',
    notNull: false,
    length: '',
    default: '',
    comment: '',
    mappedType: docs.some((d) => isDoc(d[name]) || Array.isArray(d[name])) ? 'json' : 'unknown',
    isActive: true,
    isPrimaryKey: name === '_id'
  }));
  const rows = docs.map((d, i): RowType => ({
    dbo_index: i,
    ...Object.fromEntries(names.map((n) => [n, cellOf(d[n])]))
  }));

  return { rows, columns };
}

/** Saves an editor result as a file: the rows as CSV when there are any, else the text as it is. */
export function downloadResult(name: string, kind: 'json' | 'csv', text: string, table?: DocTable): void {
  const csvCell = (v: unknown): string => {
    const t = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const asCsv = kind === 'csv' && !!table;
  const content = asCsv
    ? [
        table.columns.map((c) => csvCell(c.name)).join(','),
        ...table.rows.map((r) => table.columns.map((c) => csvCell(r[c.name])).join(','))
      ].join('\n')
    : text;
  const url = URL.createObjectURL(new Blob([content], { type: asCsv ? 'text/csv' : 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.${asCsv ? 'csv' : 'json'}`;
  link.click();
  URL.revokeObjectURL(url);
}
