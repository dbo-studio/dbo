import type { PlanNode, QueryPlan } from '@/types';

export type PlanMetric = 'time' | 'cost' | 'rows';

/** A step with its place in the tree. */
export type PlanStep = { node: PlanNode; depth: number; parent?: PlanNode };

export function planSteps(root: PlanNode, depth = 0, parent?: PlanNode): PlanStep[] {
  return [
    { node: root, depth, parent },
    ...(root.children ?? []).flatMap((child) => planSteps(child, depth + 1, root))
  ];
}

const OWN: Record<PlanMetric, (node: PlanNode) => number | undefined> = {
  time: (node) => node.selfTimeMs,
  cost: (node) => node.selfCost,
  rows: (node) => node.rowsRead ?? node.actualRows ?? node.rows
};

/** What the plan can be weighed by, the most telling first. */
export function planMetrics(plan: QueryPlan): PlanMetric[] {
  if (!plan.root) return [];
  const steps = planSteps(plan.root);
  return (['time', 'cost', 'rows'] as const).filter((metric) => steps.some(({ node }) => (OWN[metric](node) ?? 0) > 0));
}

/** Each step's part (0 to 1) of all the work in the plan. */
export function planShares(root: PlanNode, metric: PlanMetric | undefined): Map<number, number> {
  if (!metric) return new Map();
  const own = planSteps(root).map(({ node }) => [node.id, OWN[metric](node) ?? 0] as const);
  const total = own.reduce((sum, [, value]) => sum + value, 0);
  return new Map(own.map(([id, value]) => [id, total > 0 ? value / total : 0]));
}

/** The rows a step passes on: the real count when there is one. */
export const rowsOut = (node: PlanNode): number | undefined => node.actualRows ?? node.rows;

/** How far the estimate was off, as a factor of at least 1. */
export function misestimate({ rows, actualRows, loops }: PlanNode): number | undefined {
  if (rows === undefined || actualRows === undefined || loops === 0) return undefined;
  const [low, high] = [Math.max(Math.min(rows, actualRows), 1), Math.max(rows, actualRows, 1)];
  return high / low;
}

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const small = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export const formatCount = (value: number): string => whole.format(value);
export const formatShort = (value: number): string => (value < 10_000 ? whole.format(value) : short.format(value));
export const formatCost = (value: number): string => (value < 100 ? small.format(value) : formatShort(value));
export const formatShare = (share: number): string =>
  share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`;

export function formatMs(ms: number): string {
  if (ms >= 60_000) return `${small.format(ms / 60_000)} min`;
  if (ms >= 1000) return `${small.format(ms / 1000)} s`;
  return `${small.format(ms)} ms`;
}
