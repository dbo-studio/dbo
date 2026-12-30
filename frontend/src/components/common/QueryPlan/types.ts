import type { QueryPlan } from '@/types';
import type { PlanMetric } from './helpers/planMetrics';
import type { PlanTip } from './helpers/planTips';

export type PlanView = 'graph' | 'table' | 'raw';

export type QueryPlanProps = {
  plan: QueryPlan;
  loading?: boolean;
  onAnalyze?: () => void;
  /** Opens SQL to look at. Nothing here runs it. */
  onOpenSql?: (sql: string) => void;
  onAskAi?: (text: string) => void;
  onClose?: () => void;
};

/** What the views of the steps share. */
export type PlanStepsProps = {
  plan: QueryPlan;
  metric?: PlanMetric;
  shares: Map<number, number>;
  tips: PlanTip[];
  selected?: number;
  onSelect: (step: number) => void;
};
