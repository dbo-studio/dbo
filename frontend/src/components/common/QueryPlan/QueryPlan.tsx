import { useLayoutMode } from '@/hooks';
import { type JSX, useMemo, useState } from 'react';
import { planMetrics, planShares, planSteps, type PlanMetric } from './helpers/planMetrics';
import { planText } from './helpers/planText';
import { planTips } from './helpers/planTips';
import locales from '@/locales';
import PlanGraph from './PlanGraph/PlanGraph';
import PlanRaw from './PlanRaw/PlanRaw';
import PlanSide from './PlanSide/PlanSide';
import PlanTable from './PlanTable/PlanTable';
import PlanToolbar from './PlanToolbar/PlanToolbar';
import { PlanBodyStyled, PlanMainStyled, QueryPlanStyled } from './QueryPlan.styled';
import type { PlanStepsProps, PlanView, QueryPlanProps } from './types';

/** A query plan to look through: its steps, what each costs, and what could be better. */
export default function QueryPlan({
  plan,
  loading = false,
  onAnalyze,
  onOpenSql,
  onAskAi,
  onClose
}: QueryPlanProps): JSX.Element {
  const { isMobile } = useLayoutMode();
  const metrics = useMemo(() => planMetrics(plan), [plan]);
  const [view, setView] = useState<PlanView>(isMobile ? 'table' : 'graph');
  const [chosenMetric, setChosenMetric] = useState<PlanMetric>();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [selected, setSelected] = useState<number>();
  const [shownPlan, setShownPlan] = useState(plan);

  if (shownPlan !== plan) {
    setShownPlan(plan);
    setSelected(undefined);
    setDismissed([]);
  }

  const metric = chosenMetric && metrics.includes(chosenMetric) ? chosenMetric : metrics[0];
  const shares = useMemo(
    () => (plan.root ? planShares(plan.root, metric) : new Map<number, number>()),
    [plan.root, metric]
  );
  const allTips = useMemo(() => planTips(plan), [plan]);
  const tips = allTips.filter(({ id }) => !dismissed.includes(id));

  if (!plan.root) return <PlanRaw plan={plan} />;

  // The costliest step is where to look first.
  const heaviest = [...shares].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [plan.root.id, 0])[0];
  const current = selected ?? heaviest;
  const node = planSteps(plan.root).find((step) => step.node.id === current)?.node ?? plan.root;
  const steps: PlanStepsProps = { plan, metric, shares, tips, selected: node.id, onSelect: setSelected };

  return (
    <QueryPlanStyled data-testid='query-plan'>
      <PlanToolbar
        plan={plan}
        view={view}
        onView={setView}
        metrics={metrics}
        metric={metric}
        onMetric={setChosenMetric}
        loading={loading}
        onAnalyze={plan.canAnalyze ? onAnalyze : undefined}
        onAskAi={
          onAskAi && ((): void => onAskAi(`${locales.plan_ask_ai_prompt}\n\n\`\`\`text\n${planText(plan)}\n\`\`\``))
        }
        onClose={onClose}
      />
      <PlanBodyStyled stacked={isMobile}>
        <PlanMainStyled stacked={isMobile}>
          {view === 'graph' && <PlanGraph key={plan.raw} {...steps} />}
          {view === 'table' && <PlanTable {...steps} />}
          {view === 'raw' && <PlanRaw plan={plan} />}
        </PlanMainStyled>
        {view !== 'raw' && (
          <PlanSide
            plan={plan}
            node={node}
            tips={tips}
            onSelect={setSelected}
            onDismiss={(id): void => setDismissed((ids) => [...ids, id])}
            onOpenSql={onOpenSql}
          />
        )}
      </PlanBodyStyled>
    </QueryPlanStyled>
  );
}
