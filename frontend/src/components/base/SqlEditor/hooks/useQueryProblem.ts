import type * as Monaco from 'monaco-editor';
import * as monaco from 'monaco-editor';
import { useEffect } from 'react';
import { MarkerSeverity } from '../helpers/constants';
import { markerRange } from '../helpers/markerRange';
import type { SqlEditorProps } from '../types';

const OWNER = 'query-error';

/** Underlines what the database refused; Monaco shows the message on hover. */
export function useQueryProblem(
  editor: Monaco.editor.IStandaloneCodeEditor | null,
  path: string | undefined,
  problem: SqlEditorProps['problem']
): void {
  const { message, start = 0, end = 0 } = problem ?? {};

  useEffect(() => {
    const model = editor?.getModel();
    if (!model) return;
    const markers = message ? [{ message, severity: MarkerSeverity.Error, ...markerRange(model, start, end) }] : [];
    monaco.editor.setModelMarkers(model, OWNER, markers);
  }, [editor, path, message, start, end]);
}
