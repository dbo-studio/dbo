import ResultGrid from '../../AgentWorkspace/ResultGrid/ResultGrid';
import { Box } from '@mui/material';
import type { JSX } from 'react';

type Props = {
  rows: Record<string, unknown>[];
  columns: string[];
  height: number;
};

export default function ChartTableFallback({ rows, columns, height }: Props): JSX.Element {
  return (
    <Box sx={{ height }} data-testid='ai-chart' data-type='table'>
      <ResultGrid result={{ rows, columns, id: 'table', sql: '', title: '' }} showQuery={false} />
    </Box>
  );
}
