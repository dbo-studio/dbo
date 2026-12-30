import type { QueryPlan } from '@/types';
import { formatCost, formatCount, formatMs, planSteps } from './planMetrics';

const MAX_LENGTH = 6000;

/** The plan as indented lines, short enough to paste or to ask about. */
export function planText(plan: QueryPlan): string {
  if (!plan.root) return '';
  const lines = planSteps(plan.root).map(({ node, depth }) => {
    const facts = [
      node.table && `on ${node.table}`,
      node.index && `using ${node.index}`,
      node.condition && `[${node.condition}]`,
      node.selfCost !== undefined && `cost=${formatCost(node.selfCost)}`,
      node.rows !== undefined && `rows=${formatCount(node.rows)}`,
      node.actualRows !== undefined && `actual rows=${formatCount(node.actualRows)}`,
      node.selfTimeMs !== undefined && `time=${formatMs(node.selfTimeMs)}`,
      node.loops !== undefined && node.loops !== 1 && `loops=${formatCount(node.loops)}`
    ].filter(Boolean);
    return `${'  '.repeat(depth)}- ${node.op} ${facts.join(' ')}`.trimEnd();
  });
  const text = lines.join('\n');
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}\n…` : text;
}
