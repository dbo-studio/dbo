import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import Segmented from '@/components/base/Segmented/Segmented';
import { ToolbarSpacerStyled, ToolbarStyled } from '@/components/base/Toolbar/Toolbar.styled';
import locales from '@/locales';
import type { QueryPlan } from '@/types';
import { Button, IconButton, Tooltip, Typography } from '@mui/material';
import type { JSX } from 'react';
import { toast } from 'sonner';
import { useCopyToClipboard } from 'usehooks-ts';
import { formatCost, formatMs, formatShort, rowsOut, type PlanMetric } from '../helpers/planMetrics';
import type { PlanView } from '../types';

type PlanToolbarProps = {
  plan: QueryPlan;
  view: PlanView;
  onView: (view: PlanView) => void;
  metrics: PlanMetric[];
  metric?: PlanMetric;
  onMetric: (metric: PlanMetric) => void;
  loading: boolean;
  onAnalyze?: () => void;
  onAskAi?: () => void;
  onClose?: () => void;
};

const METRIC_LABELS: Record<PlanMetric, string> = {
  time: locales.plan_metric_time,
  cost: locales.plan_metric_cost,
  rows: locales.plan_metric_rows
};

function summaryOf({ root, analyzed, executionMs, planningMs }: QueryPlan): string {
  const rows = root && rowsOut(root);
  return [
    analyzed ? locales.plan_measured : locales.plan_estimated,
    executionMs !== undefined && locales.plan_execution.replace('{n}', formatMs(executionMs)),
    planningMs !== undefined && locales.plan_planning.replace('{n}', formatMs(planningMs)),
    root?.cost !== undefined && locales.plan_total_cost.replace('{n}', formatCost(root.cost)),
    rows !== null && rows !== undefined && locales.plan_total_rows.replace('{n}', formatShort(rows))
  ]
    .filter(Boolean)
    .join(' · ');
}

export default function PlanToolbar({
  plan,
  view,
  onView,
  metrics,
  metric,
  onMetric,
  loading,
  onAnalyze,
  onAskAi,
  onClose
}: PlanToolbarProps): JSX.Element {
  const [, copy] = useCopyToClipboard();

  return (
    <ToolbarStyled>
      <Segmented
        testId='plan-view'
        ariaLabel={locales.plan_view}
        value={view}
        onChange={onView}
        options={[
          { value: 'graph', label: locales.plan_view_graph },
          { value: 'table', label: locales.plan_view_table },
          { value: 'raw', label: locales.plan_view_raw }
        ]}
      />
      {metric && metrics.length > 1 && view !== 'raw' && (
        <Segmented
          testId='plan-metric'
          ariaLabel={locales.plan_metric}
          value={metric}
          onChange={onMetric}
          options={metrics.map((value) => ({ value, label: METRIC_LABELS[value] }))}
        />
      )}
      <Typography variant='caption' color='textSubdued' data-testid='plan-summary'>
        {summaryOf(plan)}
      </Typography>
      <ToolbarSpacerStyled />
      {onAnalyze && (
        <Tooltip title={locales.plan_analyze_hint}>
          <span>
            <Button variant='outlined' data-testid='plan-analyze' disabled={loading} onClick={onAnalyze}>
              {locales.plan_analyze}
            </Button>
          </span>
        </Tooltip>
      )}
      {onAskAi && (
        <Tooltip title={locales.plan_ask_ai}>
          <IconButton aria-label={locales.plan_ask_ai} onClick={onAskAi}>
            <CustomIcon type='sparkles' />
          </IconButton>
        </Tooltip>
      )}
      <Tooltip title={locales.plan_copy}>
        <IconButton
          aria-label={locales.plan_copy}
          onClick={(): void => void copy(plan.raw).then((ok) => ok && toast.success(locales.copied))}
        >
          <CustomIcon type='copy' />
        </IconButton>
      </Tooltip>
      {onClose && (
        <Tooltip title={locales.close}>
          <IconButton aria-label={locales.close} data-testid='plan-close' onClick={onClose}>
            <CustomIcon type='close' />
          </IconButton>
        </Tooltip>
      )}
    </ToolbarStyled>
  );
}
