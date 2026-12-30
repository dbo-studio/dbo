export type PlanKind =
  | 'fullScan'
  | 'indexScan'
  | 'join'
  | 'loopJoin'
  | 'sort'
  | 'aggregate'
  | 'filter'
  | 'limit'
  | 'write'
  | 'store'
  | 'other';

export type PlanFact = 'spilled' | 'heapFetches' | 'autoIndex' | 'noJoinCondition' | 'lookup' | 'conversion';

/** One step of a plan. A number the engine does not give is missing, never zero. */
export type PlanNode = {
  id: number;
  op: string;
  kind: PlanKind;
  table?: string;
  alias?: string;
  index?: string;
  condition?: string;
  /** A condition checked on rows that were already read. */
  filter?: string;
  /** Cost and time include the steps below; the self values do not. */
  cost?: number;
  selfCost?: number;
  timeMs?: number;
  selfTimeMs?: number;
  /** The estimate; over all loops once the plan was measured. */
  rows?: number;
  actualRows?: number;
  rowsRead?: number;
  loops?: number;
  facts?: PlanFact[];
  details?: { label: string; value: string }[];
  children?: PlanNode[];
};

export type MissingIndex = { table: string; columns: string[]; include?: string[]; impact: number };

export type QueryPlan = {
  engine: string;
  /** The database's message when it refused the statement; there is no root then. */
  error?: string;
  query: string;
  root: PlanNode | null;
  raw: string;
  rawFormat: 'json' | 'xml' | 'text';
  /** Measured: the query ran, and the steps carry real times and rows. */
  analyzed: boolean;
  canAnalyze: boolean;
  planningMs?: number;
  executionMs?: number;
  missingIndexes?: MissingIndex[];
};
