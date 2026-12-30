import type { ColumnType } from '@/types';
import type * as Monaco from 'monaco-editor';

/** Columns per condition bar: split view shows two at once, and the SQL editor shares the same language. */
const columnsByModel = new WeakMap<Monaco.editor.ITextModel, ColumnType[]>();

export function setConditionColumns(model: Monaco.editor.ITextModel, columns: ColumnType[]): void {
  columnsByModel.set(model, columns);
}

export function getConditionColumns(model: Monaco.editor.ITextModel): ColumnType[] | undefined {
  return columnsByModel.get(model);
}
