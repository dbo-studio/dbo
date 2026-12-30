import type * as Monaco from 'monaco-editor';
import * as monaco from 'monaco-editor';
import { useEffect } from 'react';
import type { AutoCompleteType } from '@/types';
import { DEBOUNCE_DELAYS, MarkerSeverity } from '../helpers/constants';
import { getEditorMetadata } from '../helpers/editorMetadata';
import { markerRange } from '../helpers/markerRange';
import { setSqlProblems } from '../helpers/quickFixService';
import { lintSql } from '../helpers/sqlLinter';
import { validateSql } from '../helpers/sqlValidator';

/** Marks mistakes a moment after the typing stops. `catalog` is what names are checked against. */
export function useSqlValidation(
  editor: Monaco.editor.IStandaloneCodeEditor | null,
  value: string,
  connectionType: string | undefined,
  catalog: AutoCompleteType
): void {
  useEffect(() => {
    const model = editor?.getModel();
    if (!model) return;

    const mark = (): void => {
      if (model.isDisposed()) return;
      const text = model.getValue();
      const cursor = editor?.hasTextFocus() ? editor.getPosition() : null;
      const typedAt = cursor ? model.getOffsetAt(cursor) : -1;
      const syntax = validateSql(text, connectionType).map((problem) => ({ ...problem, severity: 'error' as const }));
      // A name is not wrong while it is being written.
      const lint = lintSql(text, getEditorMetadata(model)).filter(({ isName, end }) => !isName || end !== typedAt);

      setSqlProblems(model, lint);
      monaco.editor.setModelMarkers(
        model,
        'sql-validator',
        [...syntax, ...lint].map(({ message, severity, start, end }) => ({
          message,
          severity: severity === 'error' ? MarkerSeverity.Error : MarkerSeverity.Warning,
          ...markerRange(model, start, end)
        }))
      );
    };

    let timer = window.setTimeout(mark, DEBOUNCE_DELAYS.sqlValidation);
    // Leaving a half-typed name makes it a finished one.
    const moves = editor?.onDidChangeCursorPosition(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(mark, DEBOUNCE_DELAYS.sqlValidation);
    });
    return () => {
      window.clearTimeout(timer);
      moves?.dispose();
    };
  }, [editor, value, connectionType, catalog]);
}
