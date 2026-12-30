import type * as Monaco from 'monaco-editor';
import { markerRange } from './markerRange';
import type { SqlProblem } from './sqlLinter';

const problemsByModel = new WeakMap<Monaco.editor.ITextModel, { version: number; problems: SqlProblem[] }>();

export function setSqlProblems(model: Monaco.editor.ITextModel, problems: SqlProblem[]): void {
  problemsByModel.set(model, { version: model.getVersionId(), problems });
}

/** Offers the linter's corrections (Ctrl/Cmd+. and the light bulb). */
export function quickFixService(model: Monaco.editor.ITextModel, range: Monaco.Range): Monaco.languages.CodeActionList {
  const found = problemsByModel.get(model);
  const versionId = model.getVersionId();
  // The offsets belong to the text that was checked.
  const problems = found?.version === versionId ? found.problems : [];
  const from = model.getOffsetAt(range.getStartPosition());
  const to = model.getOffsetAt(range.getEndPosition());

  const actions = problems
    .filter(({ start, end }) => start <= to && end >= from)
    .flatMap(({ fixes = [] }) => fixes)
    .map(({ title, text, start, end }, index) => ({
      title,
      kind: 'quickfix',
      isPreferred: index === 0,
      edit: {
        edits: [{ resource: model.uri, versionId, textEdit: { range: markerRange(model, start, end), text } }]
      }
    }));
  return { actions, dispose: (): void => undefined };
}
