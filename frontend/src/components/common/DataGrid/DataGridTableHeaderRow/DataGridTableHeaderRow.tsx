import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { PgsqlSorts } from '@/core/constants';
import { tools } from '@/core/utils';
import { useSelectedTab } from '@/hooks';
import { useDataStore } from '@/store/dataStore/data.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import type { ColumnType, DataTabType, TabType } from '@/types';
import { Stack, Typography, useTheme } from '@mui/material';
import type { JSX } from 'react';
import { useCallback, useMemo } from 'react';
import {
  HeaderBadgeStyled,
  SelectTableHeader,
  SortableTableHeader,
  StyledTableHead,
  StyledTableRow
} from '../DataGrid.styled';
import DataGridResizer from '../DataGridResizer/DataGridResizer';
import GridCheckbox from '../GridCheckbox';
import type { DataGridTableHeaderRowProps } from '../types';
import { HeaderColumnContentStyled, HeaderColumnTypeStyled } from './DataGridTableHeaderRow.styled';

function formatForeignKeyTooltip(column: ColumnType): string {
  const table = column.referencedTable;
  if (!table) {
    return 'Foreign key';
  }

  const schemaPrefix = column.referencedSchema ? `${column.referencedSchema}.` : '';
  const cols = column.referencedColumns?.length ? `(${column.referencedColumns.join(', ')})` : '';
  return `${schemaPrefix}${table}${cols}`;
}

export default function DataGridTableHeaderRow({
  columns,
  startResize,
  resizingColumnId,
  editable = false,
  sortable = true,
  onHeaderContextMenu,
  columnWindow
}: DataGridTableHeaderRowProps): JSX.Element {
  const selectedTab = useSelectedTab<DataTabType>();
  const theme = useTheme();

  const rows = useDataStore((s) => s.rows);
  const updateSelectedRows = useDataStore((s) => s.updateSelectedRows);
  const toggleReRunQuery = useDataStore((s) => s.toggleReRunQuery);

  const removeSort = useTabStore((s) => s.removeSort);
  const updateSorts = useTabStore((s) => s.updateSorts);
  const updateSelectedTab = useTabStore((s) => s.updateSelectedTab);

  const sorts = useMemo(() => selectedTab?.sorts ?? [], [selectedTab?.sorts]);

  const getColumnSort = useCallback(
    (column: string) => sorts.find((s) => s.column === column && s.isActive) ?? null,
    [sorts]
  );

  const resetPaginationIfNeeded = useCallback(() => {
    if ((selectedTab?.pagination?.page ?? 0) <= 1) return;

    const pagination = { ...(selectedTab?.pagination ?? { page: 1, limit: 100 }), page: 1 };

    updateSelectedTab({
      ...(selectedTab ?? ({} as TabType)),
      pagination
    });
  }, [selectedTab, updateSelectedTab]);

  const handleColumnSort = useCallback(
    (column: string, e: Pick<React.SyntheticEvent, 'target' | 'stopPropagation'>) => {
      const target = e.target as HTMLElement;

      if (target.closest('[data-resizer]') || target.closest('input')) return;

      e.stopPropagation();

      const currentSort = getColumnSort(column);

      if (!currentSort) {
        updateSorts([
          {
            index: tools.uuid(),
            column,
            operator: PgsqlSorts[0],
            isActive: true
          }
        ]);
      } else if (currentSort.operator === PgsqlSorts[0]) {
        updateSorts([{ ...currentSort, operator: PgsqlSorts[1] }]);
      } else {
        removeSort(currentSort);
      }

      resetPaginationIfNeeded();
      toggleReRunQuery();
    },
    [getColumnSort, removeSort, resetPaginationIfNeeded, toggleReRunQuery, updateSorts]
  );

  const handleSelectAll = useCallback(
    (checked: boolean) => {
      if (!checked) {
        updateSelectedRows([], true);
        return;
      }

      const allRows =
        rows?.map((row, index) => ({
          index,
          selectedColumn: '',
          row
        })) ?? [];

      updateSelectedRows(allRows, true);
    },
    [rows, updateSelectedRows]
  );

  const getSortIcon = (operator?: string) => {
    if (operator === 'ASC') return 'arrowUp';
    if (operator === 'DESC') return 'arrowDown';
    return 'sort';
  };

  return (
    <StyledTableHead>
      <StyledTableRow>
        {columnWindow && columnWindow.leftPad > 0 && (
          <th aria-hidden style={{ padding: 0, border: 0 }} colSpan={columnWindow.start} />
        )}
        {columns.slice(columnWindow?.start ?? 0, columnWindow?.end ?? columns.length).map((column) => {
          const isResizing = resizingColumnId === column.name;

          if (column.name === 'select') {
            return (
              <SelectTableHeader key='select'>
                <GridCheckbox onChange={(e) => handleSelectAll(e.target.checked)} aria-label='Select all rows' />
              </SelectTableHeader>
            );
          }

          const columnSort = getColumnSort(column.name);
          const sortIcon = getSortIcon(columnSort?.operator);

          return (
            <SortableTableHeader
              key={column.name}
              onClick={sortable ? (e) => handleColumnSort(column.name, e) : undefined}
              scope='col'
              aria-sort={
                !sortable
                  ? undefined
                  : columnSort?.operator === 'ASC'
                    ? 'ascending'
                    : columnSort?.operator === 'DESC'
                      ? 'descending'
                      : 'none'
              }
              tabIndex={sortable ? 0 : undefined}
              onKeyDown={
                sortable
                  ? (e): void => {
                      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                      e.preventDefault();
                      handleColumnSort(column.name, e);
                    }
                  : undefined
              }
              onContextMenu={(e): void => {
                e.preventDefault();
                e.stopPropagation();
                onHeaderContextMenu?.(e, column.name);
              }}
            >
              <HeaderColumnContentStyled>
                <Stack
                  spacing={1}
                  direction={'row'}
                  sx={{
                    alignItems: 'center'
                  }}
                >
                  <Typography variant='body2'>{column.name}</Typography>
                  {column.type && <HeaderColumnTypeStyled>({column.type})</HeaderColumnTypeStyled>}
                  {column.isPrimaryKey && <CustomIcon type={'key'} size='xs' color={theme.palette.text.placeholder} />}
                  {column.isForeignKey && (
                    <HeaderBadgeStyled data-testid='grid-fk-badge' title={formatForeignKeyTooltip(column)}>
                      FK
                    </HeaderBadgeStyled>
                  )}
                  {editable && column.editable === false && (
                    <CustomIcon type='lock' size='xs' color={theme.palette.text.placeholder} />
                  )}
                </Stack>
                {sortable && <CustomIcon type={sortIcon} size='xs' />}
              </HeaderColumnContentStyled>
              <DataGridResizer columnId={column.name} isResizing={isResizing} onResizeStart={startResize} />
            </SortableTableHeader>
          );
        })}
        {columnWindow && columnWindow.rightPad > 0 && (
          <th aria-hidden style={{ padding: 0, border: 0 }} colSpan={columns.length - columnWindow.end} />
        )}
      </StyledTableRow>
    </StyledTableHead>
  );
}
