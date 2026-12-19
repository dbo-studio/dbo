import { formatCellDisplayValue } from '@/core/utils/dataValue';
import { useSettingStore } from '@/store/settingStore/setting.store';
import type { ColumnType, RowType } from '@/types';

const cellToString = (value: unknown): string => {
  if (value === null || value === undefined) {
    return '';
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }
  return '';
};

/** Copy shows the painted clock. Filters keep the stored text via cellValueForFilter. */
export const cellClipboardText = (value: unknown, column?: ColumnType): string => {
  const setting = useSettingStore.getState().general.displayTimeZone || 'stored';
  if (
    column &&
    setting !== 'stored' &&
    (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint')
  ) {
    return formatCellDisplayValue(value, column, setting);
  }
  return cellToString(value);
};

const escapeCsvField = (value: string): string => {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
};

/** Serialize a rectangular cell range (one line per row) for clipboard. */
export function serializeCellsForClipboard(
  rows: RowType[],
  columnNames: string[],
  format: 'tsv' | 'csv',
  columns: ColumnType[] = []
): string {
  return rows
    .map((row) => {
      const values = columnNames.map((name) =>
        cellClipboardText(
          row[name],
          columns.find((column) => column.name === name)
        )
      );
      return format === 'tsv' ? values.join('\t') : values.map(escapeCsvField).join(',');
    })
    .join('\n');
}

/** Serialize rows (one per line) for clipboard as TSV or CSV using active data columns. */
export function serializeRowsForClipboard(rows: RowType[], columns: ColumnType[], format: 'tsv' | 'csv'): string {
  return rows.map((row) => serializeRowForClipboard(row, columns, format)).join('\n');
}

/** Serialize a row for clipboard as TSV or CSV using active data columns. */
export function serializeRowForClipboard(row: RowType, columns: ColumnType[], format: 'tsv' | 'csv'): string {
  const dataColumns = columns.filter((c) => c.name !== 'select' && c.isActive !== false);
  const values = dataColumns.map((c) => cellClipboardText(row[c.name], c));
  if (format === 'tsv') {
    return values.join('\t');
  }
  return values.map(escapeCsvField).join(',');
}

export function cellValueForFilter(value: unknown): string {
  return cellToString(value);
}
