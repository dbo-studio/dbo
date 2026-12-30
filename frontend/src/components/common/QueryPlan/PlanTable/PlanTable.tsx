import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import type { PlanNode } from '@/types';
import { Box, Typography, useTheme } from '@mui/material';
import type { JSX } from 'react';
import {
  formatCost,
  formatCount,
  formatMs,
  formatShare,
  misestimate,
  planSteps,
  type PlanMetric
} from '../helpers/planMetrics';
import { planIcon } from '../helpers/planIcon';
import { ShareBarStyled } from '../QueryPlan.styled';
import type { PlanStepsProps } from '../types';
import { PlanTableStyled, StepNameStyled } from './PlanTable.styled';

type Column = { label: string; value: (node: PlanNode) => string | undefined };

const optional = (value: number | undefined, format: (value: number) => string): string | undefined =>
  value === undefined ? undefined : format(value);

const COLUMNS: Column[] = [
  { label: locales.plan_own_time, value: (node) => optional(node.selfTimeMs, formatMs) },
  { label: locales.plan_own_cost, value: (node) => optional(node.selfCost, formatCost) },
  { label: locales.plan_rows_estimated, value: (node) => optional(node.rows, formatCount) },
  { label: locales.plan_rows_actual, value: (node) => optional(node.actualRows, formatCount) },
  { label: locales.plan_rows_read, value: (node) => optional(node.rowsRead, formatCount) },
  { label: locales.plan_loops, value: (node) => optional(node.loops, formatCount) }
];

const METRIC_LABELS: Record<PlanMetric, string> = {
  time: locales.plan_metric_time,
  cost: locales.plan_metric_cost,
  rows: locales.plan_metric_rows
};

/** The steps as an indented list with their numbers side by side. */
export default function PlanTable({ plan, metric, shares, tips, selected, onSelect }: PlanStepsProps): JSX.Element {
  const theme = useTheme();
  const steps = plan.root ? planSteps(plan.root) : [];
  const columns = COLUMNS.filter(({ value }) => steps.some(({ node }) => value(node) !== undefined));

  return (
    <PlanTableStyled data-testid='plan-table'>
      <table>
        <thead>
          <tr>
            <th>{locales.plan_step}</th>
            {metric && <th>{METRIC_LABELS[metric]}</th>}
            {columns.map(({ label }) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {steps.map(({ node, depth }) => (
            <tr key={node.id} aria-selected={node.id === selected} onClick={(): void => onSelect(node.id)}>
              <td>
                <StepNameStyled type='button' style={{ marginInlineStart: depth * 16 }}>
                  <CustomIcon type={planIcon(node.kind)} size='xs' />
                  <span>{node.op}</span>
                  <Typography component='span' variant='caption' color='textSubdued'>
                    {[node.table, node.index].filter(Boolean).join(' · ')}
                  </Typography>
                  {tips.some(({ step }) => step === node.id) && (
                    <CustomIcon type='about' size='xs' color={theme.palette.warning.main} />
                  )}
                </StepNameStyled>
              </td>
              {metric && (
                <td>
                  <Box sx={{ width: 88 }}>
                    {formatShare(shares.get(node.id) ?? 0)}
                    <ShareBarStyled share={shares.get(node.id) ?? 0} />
                  </Box>
                </td>
              )}
              {columns.map(({ label, value }) => {
                const off = label === locales.plan_rows_actual ? misestimate(node) : undefined;
                return (
                  <td key={label}>
                    {value(node) ?? '–'}
                    {off !== undefined && off >= 10 && (
                      <Typography component='span' variant='caption' color='warning' sx={{ ml: 0.5 }}>
                        {locales.plan_off.replace('{n}', formatCount(off))}
                      </Typography>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </PlanTableStyled>
  );
}
