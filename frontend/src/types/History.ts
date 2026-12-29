export type HistoryType = {
  id: number;
  connectionId: number;
  query: string;
  /** The .sql file the query was run from. */
  sourceFile?: string;
  createdAt: string;
};
