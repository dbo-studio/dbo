import DataGrid from '@/components/common/DataGrid/DataGrid';
import DataGridStatusBar from '@/components/common/DataGridStatusBar/DataGridStatusBar';
import QueryError from '@/components/common/QueryError/QueryError';
import { useDataStore } from '@/store/dataStore/data.store';
import { Box } from '@mui/material';
import type { JSX } from 'react';
import type { QueryResultGridProps } from '../types';

export default function QueryResultGrid({
  loading,
  rows,
  columns,
  errorLine,
  onLocateError
}: QueryResultGridProps): JSX.Element {
  const gridEditable = useDataStore((state) => state.gridEditable);

  const queryError = useDataStore((state) => state.queryError);

  if (queryError && !loading) return <QueryError message={queryError} line={errorLine} onLocate={onLocateError} />;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, height: '100%', minHeight: 0, overflow: 'hidden' }}>
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <DataGrid editable={gridEditable} rows={rows} columns={columns} loading={loading} />
      </Box>
      <DataGridStatusBar showPagination />
    </Box>
  );
}
