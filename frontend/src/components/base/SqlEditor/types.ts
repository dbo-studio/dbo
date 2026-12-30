import type { EditorMetadata } from './helpers/editorMetadata';
import type { RanQueryType } from '@/api/query/types';
import type { AutoCompleteType } from '@/types';

import type { AiSelectionAction } from '@/types';

export type SqlEditorProps = {
  /** Gives each document its own text, undo history and cursor. The owner disposes models it no longer needs. */
  path?: string;
  /** The connection behind the text: dialect, and what `autocomplete` describes. */
  context?: Omit<EditorMetadata, 'catalog' | 'askedAt' | 'queryClient'>;
  autocomplete: AutoCompleteType;
  /** What the database refused in the last run, underlined until it is gone. */
  problem?: { message: string; start: number; end: number };
  /** Ask the database about the statement under the cursor while typing. It is compiled, never run. */
  liveCheck?: boolean;
  value: string;
  placeholder?: string;
  editorHeight?: string | number;
  onChange?: (value: string) => void;
  onBlur?: (value: string) => void;
  onMount?: () => void;
  onRunQuery: (query?: string) => void;
  /** Shows the plan of the statement at the cursor. */
  onExplain?: () => void;
  onAiSelection?: (sql: string, action: AiSelectionAction) => void;
};

export type SqlEditorSettingType = {
  database: string;
  schema: string;
};

export interface SqlEditorRef {
  getSelectedQuery: () => string | undefined;
  /** The query to run: the selection, or all the text. */
  getQueryToRun: () => RanQueryType;
  /** The selection, or else the statement at the cursor. */
  getStatement: () => string;
  /** Selects a part of the text and brings it into view. */
  reveal: (range: { start: number; end: number }) => void;
  /** Replaces the selection (or inserts at the cursor) and keeps the editor focused. */
  insertText: (text: string) => void;
}
