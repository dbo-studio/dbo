import type { AutoCompleteType } from '@/types';

import type { AiSelectionAction } from '@/types';

export type SqlEditorProps = {
  autocomplete: AutoCompleteType;
  value: string;
  placeholder?: string;
  editorHeight?: string | number;
  onChange?: (value: string) => void;
  onBlur?: (value: string) => void;
  onMount?: () => void;
  onRunQuery: (query?: string) => void;
  /** Right-click: run only the statement the cursor is in. */
  onRunStatement?: (sql: string) => void;
  /** Right-click: save the selected text as a file. */
  onSaveSelection?: (sql: string) => void;
  readOnly?: boolean;
  /** Plain text without checks or suggestions, for very large scripts. */
  light?: boolean;
  onAiSelection?: (sql: string, action: AiSelectionAction) => void;
};

export type SqlEditorSettingType = {
  database: string;
  schema: string;
};

export interface SqlEditorRef {
  getSelectedQuery: () => string | undefined;
  /** Replaces the selection (or inserts at the cursor) and keeps the editor focused. */
  insertText: (text: string) => void;
}
