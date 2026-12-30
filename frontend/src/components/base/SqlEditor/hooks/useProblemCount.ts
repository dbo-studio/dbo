import type * as Monaco from 'monaco-editor';
import * as monaco from 'monaco-editor';
import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void): (() => void) => {
  const listener = monaco.editor.onDidChangeMarkers(onChange);
  return () => listener.dispose();
};

/** How many places the editor underlines right now, and whether one of them is an error. */
export function useProblemCount(editor: Monaco.editor.IStandaloneCodeEditor | null): {
  count: number;
  hasErrors: boolean;
} {
  const read = (): Monaco.editor.IMarker[] => {
    const resource = editor?.getModel()?.uri;
    return resource ? monaco.editor.getModelMarkers({ resource }) : [];
  };
  // The database and the editor's own rules can blame the same words.
  const count = useSyncExternalStore(
    subscribe,
    () => new Set(read().map(({ startLineNumber, startColumn }) => `${startLineNumber}:${startColumn}`)).size
  );
  const hasErrors = useSyncExternalStore(subscribe, () =>
    read().some(({ severity }) => severity === monaco.MarkerSeverity.Error)
  );
  return { count, hasErrors };
}
