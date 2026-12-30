import type { PlanNode } from '@/types';
import dagre from '@dagrejs/dagre';
import { planSteps } from './planMetrics';

export const STEP_WIDTH = 224;
export const STEP_HEIGHT = 84;

/** Places the steps left to right, the result first. */
export function planLayout(root: PlanNode): Map<number, { x: number; y: number }> {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: 'LR', nodesep: 16, ranksep: 72, marginx: 16, marginy: 16 });

  const steps = planSteps(root);
  for (const { node } of steps) graph.setNode(String(node.id), { width: STEP_WIDTH, height: STEP_HEIGHT });
  for (const { node, parent } of steps) if (parent) graph.setEdge(String(parent.id), String(node.id));
  dagre.layout(graph);

  return new Map(
    steps.map(({ node }) => {
      const { x, y } = graph.node(String(node.id)) as { x: number; y: number };
      return [node.id, { x: x - STEP_WIDTH / 2, y: y - STEP_HEIGHT / 2 }];
    })
  );
}
