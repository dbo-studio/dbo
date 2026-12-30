import { getConnectionAlias } from '@/core/db/connectionAliases';
import locales from '@/locales';
import type { PlanNode, QueryPlan } from '@/types';
import { indexForAdvice, indexForFilter, tableOf } from './indexDraft';
import { formatShort, misestimate, planMetrics, planShares, planSteps, rowsOut, type PlanStep } from './planMetrics';

export type PlanTip = {
  /** The rule and the step it is about; stable while the plan is shown. */
  id: string;
  step?: number;
  title: string;
  text: string;
  /** SQL to look at in a new tab. It is never run from here. */
  sql?: string;
  learnMore?: string;
};

type Topic = 'index' | 'statistics' | 'memory' | 'join';

const DOCS: Record<string, Partial<Record<Topic, string>>> = {
  postgresql: {
    index: 'https://www.postgresql.org/docs/current/indexes-intro.html',
    statistics: 'https://www.postgresql.org/docs/current/planner-stats.html',
    memory: 'https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-WORK-MEM',
    join: 'https://www.postgresql.org/docs/current/planner-optimizer.html'
  },
  mysql: {
    index: 'https://dev.mysql.com/doc/refman/8.4/en/optimization-indexes.html',
    statistics: 'https://dev.mysql.com/doc/refman/8.4/en/analyze-table.html',
    memory: 'https://dev.mysql.com/doc/refman/8.4/en/order-by-optimization.html',
    join: 'https://dev.mysql.com/doc/refman/8.4/en/nested-loop-joins.html'
  },
  sqlite: {
    index: 'https://www.sqlite.org/queryplanner.html',
    join: 'https://www.sqlite.org/optoverview.html'
  },
  sqlserver: {
    index: 'https://learn.microsoft.com/sql/relational-databases/sql-server-index-design-guide',
    statistics: 'https://learn.microsoft.com/sql/relational-databases/statistics/statistics',
    memory: 'https://learn.microsoft.com/sql/relational-databases/memory-management-architecture-guide',
    join: 'https://learn.microsoft.com/sql/relational-databases/performance/joins'
  },
  clickhouse: { index: 'https://clickhouse.com/docs/optimize/sparse-primary-indexes' }
};

/** Below this a full read is as fast as an index. */
const MANY_ROWS = 10_000;
const MANY_ROWS_CLICKHOUSE = 1_000_000;
/** An index pays off when few of the rows read are kept. */
const KEPT_FEW = 0.1;
const FAR_OFF = 10;

const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);

/** Advice that the numbers in the plan support, the costliest step first. A step without numbers gets none. */
export function planTips(plan: QueryPlan): PlanTip[] {
  if (!plan.root) return [];
  const driver = getConnectionAlias(plan.engine)?.driver ?? plan.engine;
  const docs = DOCS[driver] ?? {};
  const shares = planShares(plan.root, planMetrics(plan)[0]);

  const tips = (plan.missingIndexes ?? []).slice(0, 1).map((advice): PlanTip => {
    const table = advice.table.replace(/[[\]]/g, '');
    return {
      id: 'missingIndex',
      title: fill(locales.plan_tip_missing_index, { table }),
      text: fill(locales.plan_tip_missing_index_text, { impact: String(Math.round(advice.impact)) }),
      sql: indexForAdvice(advice),
      learnMore: docs.index
    };
  });

  const cutShort = plan.analyzed ? new Set<number>() : stepsCutShort(plan.root);
  const steps = planSteps(plan.root).sort((a, b) => (shares.get(b.node.id) ?? 0) - (shares.get(a.node.id) ?? 0));
  for (const step of steps) {
    const add = (rule: string, topic: Topic | undefined, title: string, text: string, sql?: string): void => {
      tips.push({
        id: `${rule}-${step.node.id}`,
        step: step.node.id,
        title,
        text,
        sql,
        learnMore: topic && docs[topic]
      });
    };
    adviseOn(cutShort.has(step.node.id) ? { ...step, node: { ...step.node, rowsRead: 0 } } : step, plan, driver, add);
  }
  return tips;
}

function adviseOn(
  { node, parent }: PlanStep,
  plan: QueryPlan,
  driver: string,
  add: (rule: string, topic: Topic | undefined, title: string, text: string, sql?: string) => void
): void {
  const facts = new Set(node.facts);
  const isAdvised = plan.missingIndexes?.some(
    (advice) => advice.table.replace(/[[\]]/g, '').split('.').at(-1) === node.table
  );
  const table = tableOf(node, plan) ?? node.table ?? '';
  const kept = keptOf(node, parent);
  const { filter, read } = scanWork(node, parent);

  if (facts.has('autoIndex')) {
    add('autoIndex', 'index', fill(locales.plan_tip_auto_index, { table }), locales.plan_tip_auto_index_text);
  }

  if (node.kind === 'fullScan' && driver === 'clickhouse' && (read ?? 0) >= MANY_ROWS_CLICKHOUSE) {
    const text = fill(locales.plan_tip_all_granules_text, { rows: formatShort(read ?? 0) });
    add('fullScan', 'index', fill(locales.plan_tip_full_scan, { table }), text);
  } else if (node.kind === 'fullScan') {
    const repeats = innerLoops(node, parent);
    if (repeats > 1 && repeats * (rowsOut(node) ?? 0) >= MANY_ROWS) {
      const text = fill(locales.plan_tip_repeated_scan_text, { loops: formatShort(repeats) });
      add('repeatedScan', 'index', fill(locales.plan_tip_repeated_scan, { table }), text);
    } else if (!isAdvised && filter && read !== undefined && read >= MANY_ROWS && kept / read <= KEPT_FEW) {
      const values = { read: formatShort(read), kept: formatShort(kept) };
      const sql = indexForFilter({ ...node, filter }, plan);
      add(
        'fullScan',
        'index',
        fill(locales.plan_tip_full_scan, { table }),
        fill(locales.plan_tip_full_scan_text, values),
        sql
      );
    }
  }

  // Many lookups of one row each are not an index that finds too much.
  const perLookup = (read ?? 0) / Math.max(node.loops ?? 1, 1);
  if (
    node.kind === 'indexScan' &&
    read !== undefined &&
    read >= MANY_ROWS &&
    perLookup >= FAR_OFF &&
    filter &&
    kept / read <= KEPT_FEW
  ) {
    const text = fill(locales.plan_tip_index_filter_text, { read: formatShort(read), kept: formatShort(kept) });
    add('indexFilter', 'index', fill(locales.plan_tip_index_filter, { index: node.index ?? table }), text);
  }

  const off = misestimate(node);
  if (
    off !== undefined &&
    off >= FAR_OFF &&
    Math.max(node.rows ?? 0, node.actualRows ?? 0) >= 1000 &&
    node.kind !== 'limit'
  ) {
    // A LIMIT above stops a step early, which is not a wrong estimate.
    const stoppedEarly = (node.actualRows ?? 0) < (node.rows ?? 0);
    const worseBelow = (node.children ?? []).some((child) => (misestimate(child) ?? 1) >= FAR_OFF);
    if (!stoppedEarly && !worseBelow) {
      const values = {
        rows: formatShort(node.rows ?? 0),
        actual: formatShort(node.actualRows ?? 0),
        factor: formatShort(off)
      };
      const isScan = node.kind === 'fullScan' || node.kind === 'indexScan';
      const statement = isScan ? statisticsFor(driver, table) : undefined;
      add('estimate', 'statistics', locales.plan_tip_estimate, fill(locales.plan_tip_estimate_text, values), statement);
    }
  }

  if (facts.has('spilled'))
    add('spilled', 'memory', fill(locales.plan_tip_spilled, { op: node.op }), locales.plan_tip_spilled_text);
  if (facts.has('heapFetches')) {
    add(
      'heapFetches',
      'index',
      fill(locales.plan_tip_heap_fetches, { table }),
      locales.plan_tip_heap_fetches_text,
      `VACUUM ${table};`
    );
  }
  if (facts.has('noJoinCondition') || isCrossJoin(node)) {
    add(
      'crossJoin',
      'join',
      locales.plan_tip_cross_join,
      fill(locales.plan_tip_cross_join_text, { rows: formatShort(kept) })
    );
  }
  if (facts.has('lookup') && (node.loops ?? kept) >= MANY_ROWS) {
    add('lookup', 'index', fill(locales.plan_tip_lookup, { table }), locales.plan_tip_lookup_text);
  }
  if (facts.has('conversion'))
    add('conversion', 'index', locales.plan_tip_conversion, locales.plan_tip_conversion_text);
}

/**
 * The steps that a LIMIT above may stop before they read everything, which an estimate does not tell. A step that needs
 * all of its input first, such as a sort, is not stopped.
 */
function stepsCutShort(node: PlanNode, isLimited = false): Set<number> {
  const readsAllFirst = node.kind === 'sort' || node.kind === 'aggregate' || node.kind === 'store';
  const below = node.kind === 'limit' || (isLimited && !readsAllFirst);
  return new Set([
    ...(isLimited ? [node.id] : []),
    ...(node.children ?? []).flatMap((child) => [...stepsCutShort(child, below)])
  ]);
}

/** What a scan reads and checks. MySQL puts the check in a step of its own above the scan. */
function scanWork(node: PlanNode, parent?: PlanNode): { filter?: string; read?: number } {
  if (parent?.kind === 'filter' && parent.children?.length === 1 && !node.filter) {
    return { filter: parent.filter, read: node.rowsRead ?? rowsOut(node) };
  }
  return { filter: node.filter, read: node.rowsRead };
}

const keptOf = (node: PlanNode, parent?: PlanNode): number =>
  rowsOut(parent?.kind === 'filter' && !node.filter ? parent : node) ?? 0;

/** How often a nested loop starts this step again; 1 when it runs once. */
function innerLoops(node: PlanNode, parent?: PlanNode): number {
  if (node.loops !== undefined) return parent?.kind === 'loopJoin' && parent.children?.[0] !== node ? node.loops : 1;
  if (parent?.kind !== 'loopJoin' || parent.children?.length !== 2 || parent.children[1] !== node) return 1;
  return rowsOut(parent.children[0]) ?? 1;
}

/** Every row meets every row: the join keeps the product of its inputs, and more than one from each. */
function isCrossJoin(node: PlanNode): boolean {
  // MySQL says so itself for a hash join.
  if (node.kind === 'join' && node.condition === 'no condition') return (rowsOut(node) ?? 0) >= MANY_ROWS;
  if (node.kind !== 'loopJoin' || node.children?.length !== 2 || node.condition || node.filter) return false;
  const [outer, inner] = node.children;
  const perLoop = (rowsOut(inner) ?? 0) / Math.max(inner.loops ?? 1, 1);
  const [left, out] = [rowsOut(outer) ?? 0, rowsOut(node) ?? 0];
  // PostgreSQL keeps the inner rows only when they do not depend on the outer row.
  const readsAll =
    inner.op === 'Materialize' ||
    planSteps(inner).every(({ node: step }) => step.kind !== 'indexScan' && !step.condition);
  return readsAll && left > 1 && perLoop > 1 && out >= MANY_ROWS && Math.abs(out / (left * perLoop) - 1) < 0.05;
}

function statisticsFor(driver: string, table: string): string | undefined {
  if (!/^\w+$/.test(table)) return undefined;
  if (driver === 'postgresql') return `ANALYZE ${table};`;
  if (driver === 'mysql') return `ANALYZE TABLE ${table};`;
  if (driver === 'sqlserver') return `UPDATE STATISTICS ${table};`;
  return undefined;
}
