import { TabMode } from '@/core/enums';
import type { TabType, EditorTabType } from '@/types/Tab';

export const isSqlEditor = (tab?: TabType): tab is EditorTabType => tab?.mode === TabMode.Query;

import type { SqlBinding } from '@/types/Tab';
import type { SqlFileInfo, SqlFormat } from '@/core/tauri/types';

export const sqlFileName = (path: string): string => path.split(/[\\/]/).pop() || 'query.sql';

// Monaco uses a single line separator; the original on-disk style is kept in the binding.
export const editorText = (text: string): string => text.replace(/\r\n?/g, '\n');

const textHash = (text: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
};

export const sqlBinding = (info: SqlFileInfo, format: SqlFormat, text: string): SqlBinding => ({
  path: info.path,
  mtimeMs: info.mtimeMs,
  readOnly: info.readOnly,
  encoding: format.encoding,
  eol: format.eol,
  detected: format.detected,
  savedHash: textHash(text),
  savedLength: text.length
});

export const isSqlDirty = (file: SqlBinding | undefined, text: string): boolean => {
  if (!file) return text.length > 0;
  return text.length !== file.savedLength || textHash(text) !== file.savedHash;
};
