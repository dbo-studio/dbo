import api from '@/api';
import type { AutoCompleteType } from '@/types';
import type * as Monaco from 'monaco-editor';
import * as monaco from 'monaco-editor';
import { useEffect, useRef } from 'react';
import { checkableStatement } from '../helpers/checkableStatement';
import { DEBOUNCE_DELAYS, MarkerSeverity } from '../helpers/constants';
import { getEditorMetadata } from '../helpers/editorMetadata';
import { markerRange } from '../helpers/markerRange';
import { findQueryError, markQueryError, type QueryErrorMark } from '../helpers/queryErrorMark';
import type { SqlEditorProps } from '../types';

const OWNER = 'live-check';

/** What the database said about each statement text, while the `catalog` it said it about lasts. */
type Answers = { catalog: AutoCompleteType; marks: Map<string, QueryErrorMark | undefined> };

/** Underlines what the database would refuse in the statement at the cursor, a moment after the typing stops. */
export function useLiveCheck(
  editor: Monaco.editor.IStandaloneCodeEditor | null,
  path: string | undefined,
  value: string,
  enabled: boolean,
  catalog: AutoCompleteType,
  problem: SqlEditorProps['problem']
): void {
  const answersRef = useRef<Answers>({ catalog, marks: new Map() });
  const failedAt = problem?.start;

  useEffect(() => {
    const model = editor?.getModel();
    if (!editor || !model) return;
    if (answersRef.current.catalog !== catalog) answersRef.current = { catalog, marks: new Map() };
    const { marks } = answersRef.current;
    let request: AbortController | undefined;

    const cursor = (): number => {
      const position = editor.getPosition();
      return position ? model.getOffsetAt(position) : 0;
    };

    const draw = (): void => {
      if (model.isDisposed()) return;
      const { connectionType } = getEditorMetadata(model);
      const text = model.getValue();
      const caret = editor.hasTextFocus() ? cursor() : -1;
      const markers = [...marks.values()].flatMap((mark) => {
        const range = mark && enabled ? findQueryError(text, mark, connectionType) : undefined;
        // The last run already says it, or the words are still being written.
        if (!mark || !range || range.start === failedAt) return [];
        if (caret >= range.end && !text.slice(range.end, caret).trim()) return [];
        return [
          { message: mark.message, severity: MarkerSeverity.Error, ...markerRange(model, range.start, range.end) }
        ];
      });
      monaco.editor.setModelMarkers(model, OWNER, markers);
    };

    const check = async (): Promise<void> => {
      if (model.isDisposed()) return;
      draw();
      const { connectionId, connectionType, database, schema } = getEditorMetadata(model);
      const text = model.getValue();
      const statement = checkableStatement(text, cursor(), connectionType);
      if (!enabled || !connectionId || !statement || marks.has(statement.query)) return;

      request?.abort();
      request = new AbortController();
      const { signal } = request;
      const { query, at } = statement;
      try {
        const answer = await api.query.checkQuery(
          { connectionId, query, database: database || undefined, schema: schema || undefined },
          signal
        );
        if (signal.aborted) return;
        marks.set(query, markQueryError(text, { ...answer, query }, at, connectionType));
        draw();
      } catch {
        // No answer is no reason to mark anything.
      }
    };

    draw();
    let timer = window.setTimeout(() => void check(), DEBOUNCE_DELAYS.liveCheck);
    const moves = editor.onDidChangeCursorPosition(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void check(), DEBOUNCE_DELAYS.liveCheck);
    });
    const blurs = editor.onDidBlurEditorText(draw);
    return () => {
      window.clearTimeout(timer);
      request?.abort();
      moves.dispose();
      blurs.dispose();
    };
  }, [editor, path, value, enabled, catalog, failedAt]);
}
