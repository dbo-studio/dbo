import ResultGrid from '../../AgentWorkspace/ResultGrid/ResultGrid';
import { Box } from '@mui/material';
import type { JSX } from 'react';

type Props = {
  onPick?: (row: Record<string, unknown>) => void;
  rows: Record<string, unknown>[];
  columns: string[];
  height: number;
};

export default function ChartTableFallback({ rows, columns, height, onPick }: Props): JSX.Element {
  return (
    <Box sx={{ height }} data-testid='ai-chart' data-type='table'>
      <ResultGrid onPick={onPick} result={{ rows, columns, id: 'table', sql: '', title: '' }} showQuery={false} />
    </Box>
  );
}
