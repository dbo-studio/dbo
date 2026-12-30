import { useLayoutMode } from '@/hooks';
import locales from '@/locales';
import type { PlanNode, QueryPlan } from '@/types';
import { Box, Typography } from '@mui/material';
import type { JSX } from 'react';
import { formatCost, formatCount, formatMs, misestimate } from '../helpers/planMetrics';
import type { PlanTip } from '../helpers/planTips';
import { PlanFactsStyled, PlanSideStyled } from './PlanSide.styled';
import PlanTipCard from './PlanTipCard/PlanTipCard';

type PlanSideProps = {
  plan: QueryPlan;
  node: PlanNode;
  tips: PlanTip[];
  onSelect: (step: number) => void;
  onDismiss: (id: string) => void;
  onOpenSql?: (sql: string) => void;
};

function factsOf(node: PlanNode): [string, string][] {
  const off = misestimate(node) ?? 1;
  const actual =
    node.actualRows !== undefined &&
    [formatCount(node.actualRows), off >= 2 && locales.plan_off.replace('{n}', formatCount(off))]
      .filter(Boolean)
      .join(', ');
  const loops = node.loops === 0 ? locales.plan_never_run : node.loops !== undefined && formatCount(node.loops);
  const facts: [string, string | false | undefined][] = [
    [locales.plan_table, [node.table, node.alias !== node.table && node.alias].filter(Boolean).join(' ')],
    [locales.plan_index, node.index],
    [locales.plan_own_time, node.selfTimeMs !== undefined && formatMs(node.selfTimeMs)],
    [locales.plan_total_time, node.timeMs !== undefined && formatMs(node.timeMs)],
    [locales.plan_own_cost, node.selfCost !== undefined && formatCost(node.selfCost)],
    [locales.plan_with_inputs, node.cost !== undefined && formatCost(node.cost)],
    [locales.plan_rows_estimated, node.rows !== undefined && formatCount(node.rows)],
    [locales.plan_rows_actual, actual],
    [locales.plan_rows_read, node.rowsRead !== undefined && formatCount(node.rowsRead)],
    [locales.plan_loops, loops],
    ...(node.details ?? []).map(({ label, value }): [string, string] => [label, value])
  ];
  return facts.filter((fact): fact is [string, string] => !!fact[1]);
}

/** Advice on the plan, and everything known about the chosen step. */
export default function PlanSide({ plan, node, tips, onSelect, onDismiss, onOpenSql }: PlanSideProps): JSX.Element {
  const { isMobile } = useLayoutMode();
  const nothing = plan.canAnalyze && !plan.analyzed ? locales.plan_no_tips_estimated : locales.plan_no_tips;

  return (
    <PlanSideStyled stacked={isMobile}>
      <Box data-testid='plan-tips'>
        <Typography variant='subtitle2' sx={{ mb: 0.5 }}>
          {locales.plan_tips}
        </Typography>
        {tips.length === 0 && (
          <Typography variant='caption' color='textSubdued'>
            {nothing}
          </Typography>
        )}
        {tips.map((tip) => (
          <PlanTipCard key={tip.id} tip={tip} onSelect={onSelect} onDismiss={onDismiss} onOpenSql={onOpenSql} />
        ))}
      </Box>
      <Box data-testid='plan-details'>
        <Typography variant='subtitle2' sx={{ mb: 0.5 }}>
          {node.op}
        </Typography>
        <PlanFactsStyled>
          {factsOf(node).map(([label, value]) => (
            <Box key={`${label} ${value}`} sx={{ display: 'contents' }}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Box>
          ))}
        </PlanFactsStyled>
      </Box>
    </PlanSideStyled>
  );
}
