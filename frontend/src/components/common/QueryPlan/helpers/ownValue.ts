import type { PlanNode } from '@/types';
import { formatCost, formatMs, formatShort, rowsOut, type PlanMetric } from './planMetrics';

/** What the step itself takes, without the steps below it. */
export function ownValue(node: PlanNode, metric: PlanMetric): string {
  if (metric === 'time') return node.selfTimeMs === undefined ? '–' : formatMs(node.selfTimeMs);
  if (metric === 'cost') return node.selfCost === undefined ? '–' : formatCost(node.selfCost);
  const rows = node.rowsRead ?? rowsOut(node);
  return rows === undefined ? '–' : formatShort(rows);
}
