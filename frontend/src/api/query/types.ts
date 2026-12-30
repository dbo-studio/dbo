import type { QueryErrorMark } from '@/components/base/SqlEditor/helpers/queryErrorMark';
import type { ColumnType, EditedRow, FilterType, RowType, SortType } from '@/types';

export type RunQueryRequestType = {
  connectionId: number;
  nodeId: string;
  limit: number;
  page: number;
  inlineQuery?: string;
  columns: string[];
  filters: FilterType[];
  sorts: SortType[];
  confirmed?: boolean;
  /** Seconds to wait before the query moves to the background (0: never). The server's default is 10. */
  backgroundAfterSeconds?: number;
};

export type RunRawQueryRequestType = {
  connectionId: number;
  query: string;
  database?: string;
  schema?: string;
  confirmed?: boolean;
  limit?: number;
  page?: number;
  backgroundAfterSeconds?: number;
  /** The tab whose open transaction the query runs in. */
  transactionTab?: string;
};

export type TransactionRequestType = {
  connectionId: number;
  tab: string;
  database?: string;
};

/** The answer to a query that outlasted its wait: it keeps running as this job. */
export type BackgroundQueryType = { status: 'background'; jobId: number };

export const isBackgroundQuery = (answer: RunQueryResponseType | BackgroundQueryType): answer is BackgroundQueryType =>
  'status' in answer && answer.status === 'background';

export type GridMetaType = {
  gridEditable: boolean;
  updatableNodeId?: string;
  editableReason?: string;
  drivingTable?: string;
  /** Rows the filters match across all pages (table data only); cached so a tab switch keeps its own count. */
  totalRows?: number;
  /** The database's message when the tab's last run failed. */
  queryError?: string;
  /** Where in the editor's text that error is. */
  queryErrorMark?: QueryErrorMark;
  /** What the editor ran for these rows, so paging and refresh repeat it and not text written since. */
  ranQuery?: RanQueryType;
};

/** A run from the editor: the text (all of it or a selection) and where it began. */
export type RanQueryType = { query: string; at: number };

export type AutoCompleteRequestType = {
  connectionId: number;
  database?: string;
  schema?: string;
};

/** Where in the query the database found its error: offsets into the text that ran. */
export type QueryErrorAtType = {
  /** The failed statement. */
  start: number;
  end: number;
  /** The exact place, when the database gives one. */
  offset?: number;
  /** What the message is about when there is no exact place, and the line (from, to) it named. */
  name?: string;
  line?: [number, number];
  hint?: string;
};

export type RunQueryResponseType = {
  query: string;
  data: RowType[];
  columns: ColumnType[];
  /** Rows the filters match across all pages (table data only). */
  total?: number;
  editable?: boolean;
  nodeId?: string;
  editableReason?: string;
  drivingTable?: string;
  /** The database's message when the statement failed; `data` then only repeats it. */
  error?: string;
  errorAt?: QueryErrorAtType;
  paginated?: boolean;
  limit?: number;
  page?: number;
};

export type UpdateQueryRequestType = {
  connectionId: number;
  nodeId: string;
  edited: EditedRow[];
  removed: RowType[];
  added: RowType[];
  confirmed?: boolean;
};

export type UpdateQueryResponseType = {
  query: string[];
  rowAffected: number;
};
