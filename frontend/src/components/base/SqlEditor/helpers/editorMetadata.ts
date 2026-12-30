import type { AutoCompleteType } from '@/types';
import type * as Monaco from 'monaco-editor';

export type EditorMetadata = {
  catalog: AutoCompleteType;
  connectionType?: string;
  /** What the catalog describes; a name in another schema is not in it. */
  database?: string;
  schema?: string;
  loading?: boolean;
};

const EMPTY: EditorMetadata = { catalog: { databases: [], views: [], schemas: [], tables: [], columns: {} } };

/** Per editor: split view, the report editor and object forms each have their own connection. */
const metadataByModel = new WeakMap<Monaco.editor.ITextModel, EditorMetadata>();

export function setEditorMetadata(model: Monaco.editor.ITextModel, metadata: EditorMetadata): void {
  metadataByModel.set(model, metadata);
}

export function getEditorMetadata(model: Monaco.editor.ITextModel): EditorMetadata {
  return metadataByModel.get(model) ?? EMPTY;
}
