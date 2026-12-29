import DataGrid from '@/components/common/DataGrid/DataGrid';
import DataGridStatusBar from '@/components/common/DataGridStatusBar/DataGridStatusBar';
import { useDataStore } from '@/store/dataStore/data.store';
import { Box, Typography } from '@mui/material';
import type { JSX } from 'react';
import type { QueryResultGridProps } from '../types';

export default function QueryResultGrid({ loading, rows, columns, source }: QueryResultGridProps): JSX.Element {
  const gridEditable = useDataStore((state) => state.gridEditable);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, height: '100%', minHeight: 0, overflow: 'hidden' }}>
      {source && (
        <Typography
          variant='caption'
          color='textSubdued'
          noWrap
          title={source}
          data-testid='result-source'
          sx={{ px: 1 }}
        >
          {source}
        </Typography>
      )}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <DataGrid editable={gridEditable} rows={rows} columns={columns} loading={loading} />
      </Box>
      <DataGridStatusBar showPagination />
    </Box>
  );
}
