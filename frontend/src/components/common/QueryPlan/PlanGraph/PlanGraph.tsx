'use no memo';

import { useTheme } from '@mui/material';
import { Background, Controls, type Edge, ReactFlow, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { planLayout, STEP_HEIGHT, STEP_WIDTH } from '../helpers/planLayout';
import { planSteps, rowsOut } from '../helpers/planMetrics';
import PlanStep, { type PlanStepNode } from '../PlanStep/PlanStep';
import type { PlanStepsProps } from '../types';
import { PlanGraphStyled } from './PlanGraph.styled';

const nodeTypes = { step: PlanStep };
/** A plan too wide to read when all of it is in view opens at this size, around the selected step. */
const READABLE_ZOOM = 0.75;

/** Lines grow with the rows they carry: one more pixel for every ten times as many. */
const lineWidth = (rows: number | undefined): number => 1 + Math.log10(Math.max(rows ?? 1, 1));

export default function PlanGraph({ plan, metric, shares, tips, selected, onSelect }: PlanStepsProps): JSX.Element {
  const theme = useTheme();
  const steps = useMemo(() => (plan.root ? planSteps(plan.root) : []), [plan.root]);
  const positions = useMemo(() => (plan.root ? planLayout(plan.root) : undefined), [plan.root]);

  const nodes = steps.map(({ node }): PlanStepNode => ({
    id: String(node.id),
    type: 'step',
    position: positions?.get(node.id) ?? { x: 0, y: 0 },
    width: STEP_WIDTH,
    height: STEP_HEIGHT,
    data: {
      node,
      metric,
      share: shares.get(node.id) ?? 0,
      tips: tips.filter(({ step }) => step === node.id).length,
      active: node.id === selected
    }
  }));
  const edges = steps.flatMap(({ node, parent }): Edge[] =>
    parent
      ? [
          {
            id: String(node.id),
            source: String(parent.id),
            target: String(node.id),
            style: { strokeWidth: lineWidth(rowsOut(node)), stroke: theme.palette.divider }
          }
        ]
      : []
  );

  const [flow, setFlow] = useState<ReactFlowInstance<PlanStepNode>>();
  const frameRef = useRef<HTMLDivElement>(null);

  // The advice, the details and the steps list can select a step that is out of view.
  useEffect(() => {
    const at = selected === undefined ? undefined : positions?.get(selected);
    const frame = frameRef.current;
    if (!flow || !at || !frame) return;
    const { x, y, zoom } = flow.getViewport();
    const [left, top] = [at.x * zoom + x, at.y * zoom + y];
    const isInView =
      left >= 0 &&
      top >= 0 &&
      left + STEP_WIDTH * zoom <= frame.clientWidth &&
      top + STEP_HEIGHT * zoom <= frame.clientHeight;
    if (isInView) return;
    void flow.setCenter(at.x + STEP_WIDTH / 2, at.y + STEP_HEIGHT / 2, { zoom });
  }, [flow, selected, positions]);

  return (
    <PlanGraphStyled ref={frameRef} data-testid='plan-graph'>
      <ReactFlow
        className={theme.palette.mode}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_event, { id }): void => onSelect(Number(id))}
        onInit={(instance): void => {
          void instance.fitView({ padding: 0.1, maxZoom: 1 }).then(async () => {
            if (instance.getZoom() < READABLE_ZOOM) await instance.zoomTo(READABLE_ZOOM);
            setFlow(instance);
          });
        }}
        nodesConnectable={false}
        nodesDraggable={false}
        edgesFocusable={false}
        deleteKeyCode={null}
        minZoom={0.1}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={16} color={theme.palette.divider} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </PlanGraphStyled>
  );
}
