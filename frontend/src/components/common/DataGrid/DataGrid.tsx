import { CircularProgress } from '@mui/material';
import { useSelectedTab } from '@/hooks';
import { useSearchStore } from '@/store/searchStore/search.store';
import type { DataTabType } from '@/types';
import locales from '@/locales';
import { RefObject, useCallback, useEffect, useRef, useState, type JSX } from 'react';
import {
  DataGridLoadingOverlayStyled,
  DataGridRootStyled,
  StyledCol,
  StyledTable,
  TableContainer,
  VirtualTableWrapper
} from './DataGrid.styled';
import DataGridContextMenu from './DataGridContextMenu/DataGridContextMenu';
import type { DataGridContextTarget } from './DataGridContextMenu/types';
import DataGridTableBodyRows from './DataGridTableBodyRows/DataGridTableBodyRows';
import DataGridTableHeaderRow from './DataGridTableHeaderRow/DataGridTableHeaderRow';
import { useColumnResize } from './hooks/useColumnResize';
import { useDataGridColumns } from './hooks/useDataGridColumns';
import { useDataGridColumnWindow } from './hooks/useDataGridColumnWindow';
import { useDataGridSearch } from './hooks/useDataGridSearch';
import { useDataGridSearchIntegration } from './hooks/useDataGridSearchIntegration';
import { useDataGridVirtualization } from './hooks/useDataGridVirtualization';
import { useDataGridKeyboard } from './hooks/useDataGridKeyboard';
import { useHandleScroll } from './hooks/useHandleScroll';
import QuickViewDialog from './QuickViewDialog/QuickViewDialog';
import SearchDialog from './SearchDialog/SearchDialog';
import type { DataGridProps } from './types';

const HEADER_HEIGHT = 40;

type GridContextMenuState = {
  mouseX: number;
  mouseY: number;
  target: DataGridContextTarget;
};

export default function DataGrid({
  rows,
  columns,
  loading,
  editable = true,
  standalone = false,
  renderCell
}: DataGridProps): JSX.Element {
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<GridContextMenuState | null>(null);

  useHandleScroll(tableContainerRef as RefObject<HTMLDivElement>);

  const { columnSizes, startResize, resizingColumnId } = useColumnResize({
    columns,
    defaultColumnWidth: 200
  });

  const { tableColumns, totalTableWidth } = useDataGridColumns({ columns, columnSizes, selectable: !standalone });

  const columnWindow = useDataGridColumnWindow({
    columns: tableColumns,
    columnSizes,
    tableContainerRef,
    defaultColumnWidth: 200
  });

  const { virtualRows, paddingTop, paddingBottom, totalSize, rowVirtualizer } = useDataGridVirtualization({
    rowsCount: rows.length,
    loading,
    tableContainerRef
  });

  // Search Everywhere asked for a column: scroll it next to the checkbox column once it has arrived.
  const nodeId = useSelectedTab<DataTabType>()?.nodeId;
  const focusColumn = useSearchStore((s) => s.focusColumn);
  useEffect(() => {
    if (standalone || loading || !focusColumn || focusColumn.nodeId !== nodeId) return;
    const at = tableColumns.findIndex((column) => column.name === focusColumn.column);
    if (at < 0) return;
    const left = tableColumns.slice(1, at).reduce((sum, column) => sum + (columnSizes[column.name] ?? 200), 0);
    tableContainerRef.current?.scrollTo({ left });
    useSearchStore.getState().setFocusColumn(null);
  }, [standalone, loading, focusColumn, nodeId, tableColumns, columnSizes]);

  const search = useDataGridSearch({ rows, columns: tableColumns });

  const { isSearchDialogOpen, setIsSearchDialogOpen, currentMatch } = useDataGridSearchIntegration({
    search,
    rowVirtualizer
  });

  const { onKeyDown } = useDataGridKeyboard({
    containerRef: tableContainerRef,
    rows,
    tableColumns,
    columnSizes,
    enabled: !standalone
  });

  const openContextMenu = useCallback(
    (event: React.MouseEvent, target: DataGridContextTarget): void => {
      if (standalone) return;
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        mouseX: event.clientX + 2,
        mouseY: event.clientY - 6,
        target
      });
    },
    [standalone]
  );

  const closeContextMenu = useCallback((): void => {
    setContextMenu(null);
  }, []);

  const handleEmptyContextMenu = useCallback(
    (event: React.MouseEvent): void => {
      openContextMenu(event, { type: 'empty' });
    },
    [openContextMenu]
  );

  const handleCellContextMenu = useCallback(
    (event: React.MouseEvent, columnName: string): void => {
      openContextMenu(event, { type: 'cell', columnName });
    },
    [openContextMenu]
  );

  const handleHeaderContextMenu = useCallback(
    (event: React.MouseEvent, columnName: string): void => {
      openContextMenu(event, { type: 'header', columnName });
    },
    [openContextMenu]
  );

  return (
    <DataGridRootStyled>
      {!standalone && <QuickViewDialog editable={editable} />}
      <SearchDialog open={isSearchDialogOpen} onClose={() => setIsSearchDialogOpen(false)} search={search} />
      <TableContainer
        ref={tableContainerRef}
        sx={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          outline: 'none',
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 }
        }}
        tabIndex={0}
        aria-label={locales.data}
        aria-busy={loading}
        onKeyDown={onKeyDown}
        onContextMenu={handleEmptyContextMenu}
        data-testid='data-grid-container'
      >
        {loading && (
          <DataGridLoadingOverlayStyled>
            <CircularProgress aria-label={locales.loading} size={30} />
          </DataGridLoadingOverlayStyled>
        )}
        <VirtualTableWrapper height={totalSize + HEADER_HEIGHT}>
          <StyledTable data-testid='data-grid' width={totalTableWidth}>
            <colgroup>
              {tableColumns.map((column) => (
                <StyledCol key={column.name} width={columnSizes[column.name]} />
              ))}
            </colgroup>
            <DataGridTableHeaderRow
              columns={tableColumns}
              startResize={startResize}
              resizingColumnId={resizingColumnId}
              editable={editable}
              sortable={!standalone}
              onHeaderContextMenu={handleHeaderContextMenu}
              columnWindow={columnWindow}
            />
            <DataGridTableBodyRows
              renderCell={renderCell}
              standalone={standalone}
              editable={editable}
              rows={rows}
              columns={tableColumns}
              context={handleCellContextMenu}
              virtualRows={virtualRows}
              paddingTop={paddingTop}
              paddingBottom={paddingBottom}
              searchTerm={search.searchTerm}
              currentMatch={currentMatch}
              columnWindow={columnWindow}
            />
          </StyledTable>
        </VirtualTableWrapper>
      </TableContainer>
      <DataGridContextMenu
        contextMenu={contextMenu ? { mouseX: contextMenu.mouseX, mouseY: contextMenu.mouseY } : null}
        onClose={closeContextMenu}
        target={contextMenu?.target ?? null}
      />
    </DataGridRootStyled>
  );
}
