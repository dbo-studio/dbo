import type { RanQueryType } from '@/api/query/types';
import type { SqlEditorProps, SqlEditorRef } from '@/components/base/SqlEditor/types.ts';
import { getEditorFontFamily } from '@/core/fonts';
import { focusAssistant } from '@/hooks/useAiBridge';
import { useLatestRef } from '@/hooks/useLatestRef';
import { shortcuts } from '@/core/utils';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store.ts';
import { useTabStore } from '@/store/tabStore/tab.store.ts';
import Editor, { useMonaco, type OnMount } from '@monaco-editor/react';
import { useQueryClient } from '@tanstack/react-query';
import { Box, CircularProgress } from '@mui/material';
import type * as Monaco from 'monaco-editor';
import { useEffect, useImperativeHandle, useRef, useState, type JSX } from 'react';
import { statementIndexAt } from './helpers/checkableStatement.ts';
import { editorConfig } from './helpers/editorConfig.ts';
import { getEditorMetadata, setEditorMetadata } from './helpers/editorMetadata.ts';
import { markerRange } from './helpers/markerRange.ts';
import { splitStatements } from './helpers/queryErrorMark.ts';
import { formatQuery } from './helpers/formatQuery.ts';
import { setupLanguage } from '../CodeEditor/helpers/languageSetup.ts';
import { registerSqlCompletions } from './helpers/languageSetup.ts';
import { useInlineAITrigger } from './hooks/useInlineAITrigger.ts';
import { useLiveCheck } from './hooks/useLiveCheck.ts';
import { useProblemCount } from './hooks/useProblemCount.ts';
import { useQueryProblem } from './hooks/useQueryProblem.ts';
import { useSqlValidation } from './hooks/useSqlValidation.ts';
import { ProblemCountStyled, SqlEditorStyled } from './SqlEditor.styled.ts';

export default function SqlEditor({
  ref,
  autocomplete,
  context,
  path,
  value,
  problem,
  liveCheck = false,
  editorHeight,
  onChange,
  onBlur,
  onMount,
  onRunQuery,
  onExplain,
  onAiSelection
}: SqlEditorProps & { ref?: React.RefObject<SqlEditorRef | null> }): JSX.Element {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor>(null);
  const [mountedEditor, setMountedEditor] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const theme = useSettingStore((state) => state.theme);
  const monaco = useMonaco();
  const selectedTabId = useTabStore((state) => state.selectedTabId);
  /** Texts sent to onChange that have not come back as `value` yet. */
  const typedRef = useRef<string[]>([]);
  const pathRef = useRef(path);
  const isReplacingRef = useRef(false);

  useInlineAITrigger(mountedEditor);
  useQueryProblem(mountedEditor, path, problem);

  // Monaco keeps the handlers of the first render; the tab behind them changes.
  const latest = useLatestRef({ value, context, onChange, onBlur, onRunQuery, onExplain, onAiSelection });

  const handleEditorDidMount: OnMount = (editorInstance) => {
    editorRef.current = editorInstance;
    setMountedEditor(editorInstance);

    editorInstance.addAction({
      id: shortcuts.runQuery.id,
      keybindings: shortcuts.runQuery.monaco ?? [],
      run: (): void => latest.current.onRunQuery(editorInstance.getValue()),
      label: shortcuts.runQuery.label
    });

    // Monaco binds Ctrl/Cmd+L to "expand line selection" and swallows the key before the app sees it.
    editorInstance.addAction({
      id: shortcuts.focusAssistant.id,
      keybindings: shortcuts.focusAssistant.monaco ?? [],
      run: focusAssistant,
      label: shortcuts.focusAssistant.label
    });

    if (shortcuts.formatSql.monaco) {
      editorInstance.addAction({
        id: shortcuts.formatSql.id,
        keybindings: shortcuts.formatSql.monaco,
        run: (): void => {
          const range = editorInstance.getModel()?.getFullModelRange();
          if (!range) return;
          const text = formatQuery(editorInstance.getValue(), latest.current.context?.connectionType);
          // An edit, unlike setValue, can be undone.
          editorInstance.pushUndoStop();
          editorInstance.executeEdits('format', [{ range, text }]);
          editorInstance.pushUndoStop();
        },
        label: shortcuts.formatSql.label
      });
    }

    if (onExplain) {
      editorInstance.addAction({
        id: 'explain-plan',
        label: locales.plan_explain,
        contextMenuGroupId: 'navigation',
        run: (): void => latest.current.onExplain?.()
      });
    }

    if (onAiSelection) {
      const registerAiAction = (id: string, label: string, action: 'explain' | 'optimize' | 'fix') => {
        editorInstance.addAction({
          id,
          label,
          contextMenuGroupId: 'ai',
          contextMenuOrder: action === 'explain' ? 1 : action === 'optimize' ? 2 : 3,
          run: (ed): void => {
            const selection = ed.getSelection();
            const sql = selection && !selection.isEmpty() ? ed.getModel()?.getValueInRange(selection) : ed.getValue();
            if (sql) {
              latest.current.onAiSelection?.(sql, action);
            }
          }
        });
      };

      registerAiAction('ai-explain-selection', locales.ai_explain_selection, 'explain');
      registerAiAction('ai-optimize-selection', locales.ai_optimize_selection, 'optimize');
      registerAiAction('ai-fix-selection', locales.ai_fix_selection, 'fix');
    }

    editorInstance.onDidBlurEditorText(() => {
      const currentValue = editorInstance.getValue();
      if (currentValue !== latest.current.value) {
        latest.current.onBlur?.(currentValue);
      }
    });

    if (onMount) {
      onMount();
    }
  };

  const handleEditorChange = (newValue: string | undefined): void => {
    if (!onChange || newValue === undefined || isReplacingRef.current) return;
    typedRef.current.push(newValue);
    onChange(newValue);
  };

  useImperativeHandle(ref, () => ({
    getSelectedQuery: (): string | undefined => {
      const editor = editorRef.current;
      if (!editor) return undefined;

      const selection = editor.getSelection();
      if (selection && !selection.isEmpty()) {
        return editor.getModel()?.getValueInRange(selection);
      }
      return editor.getValue();
    },
    getQueryToRun: (): RanQueryType => {
      const model = editorRef.current?.getModel();
      const selection = editorRef.current?.getSelection();
      if (!model) return { query: value, at: 0 };
      if (!selection || selection.isEmpty()) return { query: model.getValue(), at: 0 };
      return { query: model.getValueInRange(selection), at: model.getOffsetAt(selection.getStartPosition()) };
    },
    getStatement: (): string => {
      const model = editorRef.current?.getModel();
      const selection = editorRef.current?.getSelection();
      if (!model || !selection) return value;
      if (!selection.isEmpty()) return model.getValueInRange(selection);
      const text = model.getValue();
      const statements = splitStatements(text, context?.connectionType);
      const statement = statements[statementIndexAt(statements, model.getOffsetAt(selection.getPosition()))];
      return statement ? text.slice(statement.start, statement.end) : '';
    },
    reveal: ({ start, end }): void => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!editor || !model) return;
      const range = markerRange(model, start, end);
      editor.setSelection(range);
      editor.revealRangeInCenterIfOutsideViewport(range);
      editor.focus();
    },
    insertText: (text: string): void => {
      const editor = editorRef.current;
      const selection = editor?.getSelection();
      if (!editor || !selection) return;

      editor.executeEdits('sql-key-bar', [{ range: selection, text, forceMoveMarkers: true }]);
      editor.focus();
    }
  }));

  const queryClient = useQueryClient();
  const { connectionId, connectionType, database, schema, loading } = context ?? {};
  useEffect(() => {
    const model = mountedEditor?.getModel();
    if (!mountedEditor || !model) return;
    const { askedAt } = getEditorMetadata(model);
    setEditorMetadata(model, {
      catalog: autocomplete,
      connectionId,
      queryClient,
      connectionType,
      database,
      schema,
      loading,
      askedAt
    });

    // The tables arrived while the cursor was still waiting for them.
    const cursor = mountedEditor.getPosition();
    const isWaiting = askedAt !== undefined && cursor && model.getOffsetAt(cursor) === askedAt;
    if (isWaiting && autocomplete.tables.length > 0 && mountedEditor.hasTextFocus()) {
      mountedEditor.trigger('catalog', 'editor.action.triggerSuggest', {});
    }
  }, [mountedEditor, path, autocomplete, connectionId, queryClient, connectionType, database, schema, loading]);

  // After the metadata above: names are checked against it.
  useSqlValidation(mountedEditor, value, connectionType, autocomplete);
  useLiveCheck(mountedEditor, path, value, liveCheck, autocomplete, problem);
  const { count, hasErrors } = useProblemCount(mountedEditor);

  // Typed text is never written back: when React lags a keystroke behind, that moves the cursor. Only a value that did
  // not come from this editor (a tab switch, Beautify, an AI query) replaces the text.
  useEffect(() => {
    const range = mountedEditor?.getModel()?.getFullModelRange();
    if (!mountedEditor || !range) return;

    const echo = pathRef.current === path ? typedRef.current.indexOf(value) : -1;
    pathRef.current = path;
    if (echo >= 0) {
      typedRef.current.splice(0, echo + 1);
      return;
    }

    typedRef.current = [];
    if (mountedEditor.getValue() === value) return;
    isReplacingRef.current = true;
    mountedEditor.pushUndoStop();
    mountedEditor.executeEdits('value', [{ range, text: value, forceMoveMarkers: true }]);
    mountedEditor.pushUndoStop();
    isReplacingRef.current = false;
  }, [mountedEditor, path, value]);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.layout();
    }
  }, [selectedTabId]);

  useEffect(() => {
    if (monaco) {
      registerSqlCompletions(monaco);
      void (async () => {
        await setupLanguage(monaco, theme.editorTheme);
      })();
    }
  }, [monaco, theme.editorTheme]);

  return (
    <SqlEditorStyled>
      <Editor
        height={editorHeight ?? '100%'}
        width='100%'
        theme={theme.editorTheme}
        language='sql'
        defaultValue={value}
        path={path}
        keepCurrentModel={path !== undefined}
        options={{
          ...editorConfig,
          // The right-click menu carries the AI Explain/Optimize/Fix actions.
          contextmenu: !!onAiSelection,
          fontSize: theme.editorFontSize,
          fontFamily: getEditorFontFamily(theme.editorFont)
        }}
        onMount={handleEditorDidMount}
        onChange={handleEditorChange}
        loading={
          <Box sx={{ p: 2 }}>
            <CircularProgress aria-label={locales.loading} />
          </Box>
        }
      />
      {count > 0 && (
        <ProblemCountStyled
          tone={hasErrors ? 'error' : 'warning'}
          data-testid='sql-problems'
          onClick={(): void => {
            mountedEditor?.focus();
            mountedEditor?.trigger('problems', 'editor.action.marker.next', {});
          }}
        >
          {count === 1 ? locales.sql_problem_one : locales.sql_problem_many.replace('{n}', String(count))}
        </ProblemCountStyled>
      )}
    </SqlEditorStyled>
  );
}
