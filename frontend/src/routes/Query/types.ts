import type { AutoCompleteType, ColumnType, RowType } from '@/types';

export type QueryEditorLeadingProps = {
  databases: string[];
  schemas: string[];
  /** Tables and columns for the suggestions are on their way. */
  catalogLoading?: boolean;
  /** Set when they could not be loaded. */
  onRetryCatalog?: () => void;
};

export type QueryEditorActionsProps = {
  /** Folds the secondary actions into a three-dot menu when the bar is narrow. */
  collapsed?: boolean;
  onFormat: () => void;
  onRunQuery: (query?: string) => void;
  onAiExplain: () => void;
  /** Shows the query plan; left out where there is none. */
  onExplain?: () => void;
  loading: boolean;
  /** Replaces the SQL formatter and hides minify and export (for non-SQL editors). */
  formatQuery?: () => void;
  /** Replaces the SQL export dialog; receives the clicked button as the menu anchor. */
  onExport?: (anchor: HTMLElement) => void;
  /** Replaces the data-store cancel when the editor runs its own requests. */
  onStop?: () => void;
};

export type QueryEditorActionBarProps = QueryEditorLeadingProps & {
  onFormat: () => void;
  onRunQuery: (query?: string) => void;
  onAiExplain: () => void;
  /** Shows the query plan; left out where there is none. */
  onExplain?: () => void;
  loading: boolean;
  /** Replaces the SQL formatter and hides minify and export (for non-SQL editors). */
  formatQuery?: () => void;
  onExport?: (anchor: HTMLElement) => void;
  onStop?: () => void;
};

export type QueryEditorProps = {
  autocomplete: AutoCompleteType;
};

export type QueryResultGridProps = {
  loading: boolean;
  rows: RowType[];
  columns: ColumnType[];
  errorLine?: number;
  onLocateError?: () => void;
};
