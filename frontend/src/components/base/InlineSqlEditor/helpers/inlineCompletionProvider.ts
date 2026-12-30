import type { ColumnType } from '@/types';
import type * as Monaco from 'monaco-editor';
import { CompletionItemKind } from '../../SqlEditor/helpers/constants';
import { getConditionColumns } from './conditionContext';

const OPERATORS = ['=', '!=', '>', '>=', '<', '<=', 'LIKE', 'ILIKE', 'IN', 'BETWEEN', 'IS NULL', 'IS NOT NULL', 'NOT LIKE', 'NOT IN']; // prettier-ignore

/** A column followed by nothing but an optional NOT, at the start of a condition. */
const AFTER_COLUMN = /(?:^|\b(?:and|or|not|where)\s+|\(\s*)("[^"]+"|`[^`]+`|[\p{L}_][\p{L}\p{M}\p{N}_$]*)\s+$/iu;
const CONDITION_START = /(?:^|\b(?:and|or|not|where)\s+|\()\s*$/i;
const VALUE_START =
  /("[^"]+"|`[^`]+`|[\p{L}_][\p{L}\p{M}\p{N}_$]*)\s*(?:[=<>!]+|\s(?:not\s+)?(?:i?like|between|in\s*\((?:[^()]*,)?))\s*$/iu;
const BETWEEN_SECOND_VALUE = /\bbetween\s+\S+\s+and\s+$/i;
const RESERVED = /^(?:and|or|not|where|is|null|like|ilike|in|between)$/i;

const unquote = (name: string): string => name.replace(/^["`]|["`]$/g, '');

function valuesFor(column: ColumnType | undefined): string[] {
  if (column?.mappedType === 'boolean') return ['true', 'false'];
  return (column?.enumValues ?? []).map((value) => `'${value.replaceAll("'", "''")}'`);
}

export const completionService = (
  model: Monaco.editor.ITextModel,
  position: Monaco.Position
): Monaco.languages.CompletionList => {
  const columns = getConditionColumns(model);
  if (!columns) return { suggestions: [] };

  const word = model.getWordUntilPosition(position);
  const line = model.getLineContent(position.lineNumber);
  // Text inside quotes says nothing about where the caret is in the condition.
  const before = line.slice(0, word.startColumn - 1).replace(/'(?:[^']|'')*'/g, '0');
  if (before.includes("'")) return { suggestions: [] };

  const range = {
    startLineNumber: position.lineNumber,
    endLineNumber: position.lineNumber,
    startColumn: word.startColumn,
    endColumn: word.endColumn
  };
  const items = (texts: string[], detail: string, next: boolean): Monaco.languages.CompletionItem[] =>
    texts.map((text, index) => ({
      label: text,
      kind: CompletionItemKind.Keyword,
      detail,
      insertText: next ? `${text} ` : text,
      sortText: String(index).padStart(4, '0'),
      ...(next ? { command: { id: 'editor.action.triggerSuggest', title: '' } } : {}),
      range
    }));

  if (BETWEEN_SECOND_VALUE.test(before)) return { suggestions: [] };

  const value = VALUE_START.exec(before);
  if (value) {
    const column = columns.find((c) => c.name === unquote(value[1]));
    return { suggestions: items(valuesFor(column), 'value', false) };
  }

  if (CONDITION_START.test(before)) {
    return {
      suggestions: columns.map((column, index) => {
        const name =
          /^[\p{L}_][\p{L}\p{M}\p{N}_$]*$/u.test(column.name) && !RESERVED.test(column.name)
            ? column.name
            : `"${column.name.replaceAll('"', '""')}"`;
        return {
          label: column.name,
          kind: CompletionItemKind.Field,
          detail: column.type,
          insertText: `${name} `,
          sortText: String(index).padStart(4, '0'),
          command: { id: 'editor.action.triggerSuggest', title: '' },
          range
        };
      })
    };
  }

  const afterColumn = AFTER_COLUMN.exec(before);
  if (afterColumn && !RESERVED.test(afterColumn[1])) {
    return { suggestions: items(OPERATORS, 'operator', true) };
  }

  return { suggestions: /\s$/.test(before) ? items(['AND', 'OR'], 'join', true) : [] };
};
