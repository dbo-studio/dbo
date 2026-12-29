import type { NoSQLItem } from '@/api/nosql/types';
import DataTable from '@/components/common/DataTable/DataTable';
import { parseElasticJson } from '@/core/db/elasticConsole';
import type { ColumnType, RowType } from '@/types';
import type { JSX } from 'react';

type Props = { items: NoSQLItem[]; loading: boolean; onPick: (id: string) => void };

/** More columns than this are not readable side by side; pick fields to choose which ones to see. */
const MAX_COLUMNS = 50;

/** Documents side by side, one column per top-level field. A row opens the document. */
export default function ElasticTable({ items, loading, onPick }: Props): JSX.Element {
  // A document too large for a list arrives without its value and shows only its id.
  const docs = items.map((item) =>
    typeof item.value === 'string' ? (parseElasticJson(item.value) as Record<string, unknown>) : {}
  );
  const names = [...new Set(docs.flatMap((doc) => Object.keys(doc)))].slice(0, MAX_COLUMNS);
  const rows = docs.map((doc, i) => ({
    ...Object.fromEntries(
      names.map((name) => {
        const value = doc[name];
        return [name, value !== null && typeof value === 'object' ? JSON.stringify(value) : (value ?? '')];
      })
    ),
    dbo_index: i
  })) as RowType[];

  return (
    <DataTable
      rows={rows}
      columns={names.map((name) => ({ name, type: 'text' }) as ColumnType)}
      loading={loading}
      onPick={(row): void => onPick(items[row.dbo_index].id)}
    />
  );
}
