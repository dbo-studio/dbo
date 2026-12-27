import { formatCellDisplayValue } from '@/core/utils/dataValue';
import { useSettingStore } from '@/store/settingStore/setting.store';
import type { ColumnType, RowType } from '@/types';
import { LinearProgress, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';
import type { JSX, ReactNode } from 'react';

type DataTableProps = {
  rows: RowType[];
  columns: ColumnType[];
  onPick?: (row: RowType) => void;
  loading?: boolean;
  /** Return a node to replace the default cell content, or undefined to keep it. */
  renderCell?: (row: RowType, column: string) => ReactNode;
};

/** Light read-only table in the data grid's look. Use DataGrid only when you need selection, editing or resizing. */
export default function DataTable({ rows, columns, loading = false, renderCell, onPick }: DataTableProps): JSX.Element {
  const displayTimeZone = useSettingStore((state) => state.general.displayTimeZone || 'stored');

  return (
    <TableContainer sx={{ flex: 1, minWidth: 0, height: '100%' }}>
      {loading && <LinearProgress />}
      <Table stickyHeader size='small'>
        <TableHead>
          <TableRow>
            {columns.map((column) => (
              <TableCell key={column.name}>{column.name}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.dbo_index}
              hover={!!onPick}
              tabIndex={onPick ? 0 : undefined}
              sx={{ cursor: onPick ? 'pointer' : undefined }}
              onClick={onPick ? () => onPick(row) : undefined}
              onKeyDown={
                onPick
                  ? (event) => {
                      if (event.key === 'Enter') onPick(row);
                    }
                  : undefined
              }
            >
              {columns.map((column) => {
                const custom = renderCell?.(row, column.name);
                const value = row[column.name];
                const text = formatCellDisplayValue(value, column, displayTimeZone);
                return (
                  <TableCell key={column.name} title={custom === undefined ? text : undefined} sx={{ maxWidth: 400 }}>
                    {custom !== undefined ? (
                      custom
                    ) : value === null || value === undefined ? (
                      <span style={{ fontStyle: 'italic', opacity: 0.6 }}>NULL</span>
                    ) : (
                      text
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
