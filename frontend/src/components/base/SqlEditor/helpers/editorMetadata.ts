import type { AutoCompleteType } from '@/types';
import type { QueryClient } from '@tanstack/react-query';
import type * as Monaco from 'monaco-editor';

export type EditorMetadata = {
  catalog: AutoCompleteType;
  connectionId?: number;
  /** Holds the table structures read so far. */
  queryClient?: QueryClient;
  connectionType?: string;
  /** What the catalog describes; a name in another schema is not in it. */
  database?: string;
  schema?: string;
  loading?: boolean;
  /** Where suggestions were asked for while the catalog was loading. */
  askedAt?: number;
};

const empty = (): EditorMetadata => ({ catalog: { databases: [], views: [], schemas: [], tables: [], columns: {} } });

/** Per editor: split view, the report editor and object forms each have their own connection. */
const metadataByModel = new WeakMap<Monaco.editor.ITextModel, EditorMetadata>();

export function setEditorMetadata(model: Monaco.editor.ITextModel, metadata: EditorMetadata): void {
  metadataByModel.set(model, metadata);
}

export function getEditorMetadata(model: Monaco.editor.ITextModel): EditorMetadata {
  return metadataByModel.get(model) ?? empty();
}
