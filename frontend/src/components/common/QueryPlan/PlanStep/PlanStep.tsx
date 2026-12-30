import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import type { PlanNode } from '@/types';
import { Box, Typography, useTheme } from '@mui/material';
import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { type JSX, memo } from 'react';
import { formatShare, formatShort, rowsOut } from '../helpers/planMetrics';
import { ownValue } from '../helpers/ownValue';
import type { PlanMetric } from '../helpers/planMetrics';
import { planIcon } from '../helpers/planIcon';
import { ShareBarStyled } from '../QueryPlan.styled';
import { PlanStepRowStyled, PlanStepStyled } from './PlanStep.styled';

export type PlanStepNode = Node<
  { node: PlanNode; metric?: PlanMetric; share: number; tips: number; active: boolean },
  'step'
>;

/** One step in the diagram. */
function PlanStep({ data: { node, metric, share, tips, active } }: NodeProps<PlanStepNode>): JSX.Element {
  const theme = useTheme();
  const rows = rowsOut(node);

  return (
    <PlanStepStyled active={active} flagged={tips > 0} data-testid={`plan-step-${node.id}`}>
      <Handle type='target' position={Position.Left} />
      <PlanStepRowStyled>
        <CustomIcon type={planIcon(node.kind)} size='xs' />
        <Typography variant='subtitle2' noWrap title={node.op} sx={{ flex: 1 }}>
          {node.op}
        </Typography>
        {tips > 0 && <CustomIcon type='about' size='xs' color={theme.palette.warning.main} />}
      </PlanStepRowStyled>
      <Typography variant='caption' color='textSubdued' noWrap title={node.condition}>
        {[node.table, node.index].filter(Boolean).join(' · ') || node.condition || '\u00a0'}
      </Typography>
      <Box>
        {metric && <ShareBarStyled share={share} />}
        <PlanStepRowStyled sx={{ justifyContent: 'space-between' }}>
          <Typography variant='caption' noWrap>
            {metric ? `${formatShare(share)} · ${ownValue(node, metric)}` : '\u00a0'}
          </Typography>
          {rows !== undefined && metric !== 'rows' && (
            <Typography variant='caption' color='textSubdued' noWrap>
              {locales.plan_total_rows.replace('{n}', formatShort(rows))}
            </Typography>
          )}
        </PlanStepRowStyled>
      </Box>
      <Handle type='source' position={Position.Right} />
    </PlanStepStyled>
  );
}

export default memo(PlanStep);
