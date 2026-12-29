import type { SqlEditorProps, SqlEditorRef } from '@/components/base/SqlEditor/types.ts';
import { getEditorFontFamily } from '@/core/fonts';
import { focusAssistant } from '@/hooks/useAiBridge';
import { useLatestRef } from '@/hooks/useLatestRef';
import { statementAt } from '@/core/sqlFiles/statementAt';
import { shortcuts, tools } from '@/core/utils';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store.ts';
import { useTabStore } from '@/store/tabStore/tab.store.ts';
import Editor, { useMonaco, type OnMount } from '@monaco-editor/react';
import { Box, CircularProgress } from '@mui/material';
import type * as Monaco from 'monaco-editor';
import { useEffect, useImperativeHandle, useRef, useState, type JSX } from 'react';
import { changeMetaProviderSetting } from './helpers/dbMetaProvider.ts';
import { editorConfig } from './helpers/editorConfig.ts';
import { setupLanguage } from './helpers/languageSetup.ts';
import { useInlineAITrigger } from './hooks/useInlineAITrigger.ts';
import { useSqlValidation } from './hooks/useSqlValidation.ts';

export default function SqlEditor({
  ref,
  autocomplete,
  value,
  editorHeight,
  onChange,
  onBlur,
  onMount,
  onRunQuery,
  onRunStatement,
  onSaveSelection,
  readOnly = false,
  light = false,
  onAiSelection
}: SqlEditorProps & { ref?: React.RefObject<SqlEditorRef | null> }): JSX.Element {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor>(null);
  const [mountedEditor, setMountedEditor] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const theme = useSettingStore((state) => state.theme);
  const monaco = useMonaco();
  const selectedTabId = useTabStore((state) => state.selectedTabId);

  useInlineAITrigger(light ? null : mountedEditor);
  useSqlValidation(mountedEditor, light ? '' : value);
  // Monaco actions are registered once; the refs keep them calling the latest handlers.
  const runStatementRef = useLatestRef(onRunStatement);
  const saveSelectionRef = useLatestRef(onSaveSelection);

  const handleEditorDidMount: OnMount = (editorInstance) => {
    editorRef.current = editorInstance;
    setMountedEditor(editorInstance);

    editorInstance.addAction({
      id: shortcuts.runQuery.id,
      keybindings: shortcuts.runQuery.monaco ?? [],
      run: (): void => onRunQuery(editorInstance.getValue()),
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
          const formatted = tools.formatSql(editorInstance.getValue(), 'postgresql');
          editorInstance.setValue(formatted);
          onChange?.(formatted);
        },
        label: shortcuts.formatSql.label
      });
    }

    if (onRunStatement) {
      editorInstance.addAction({
        id: 'run-statement',
        label: locales.run_statement,
        contextMenuGroupId: '1_run',
        run: (ed): void => {
          const model = ed.getModel();
          const position = ed.getPosition();
          const sql = model && position && statementAt(model.getValue(), model.getOffsetAt(position));
          if (sql) runStatementRef.current?.(sql);
        }
      });
    }

    if (onSaveSelection) {
      editorInstance.addAction({
        id: 'save-selection',
        label: locales.sql_file_save_selection,
        precondition: 'editorHasSelection',
        contextMenuGroupId: '1_run',
        run: (ed): void => {
          const selection = ed.getSelection();
          const sql = selection && ed.getModel()?.getValueInRange(selection);
          if (sql) saveSelectionRef.current?.(sql);
        }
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
              onAiSelection(sql, action);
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
      if (currentValue !== (value?.toString() ?? '')) {
        onBlur?.(currentValue);
      }
    });

    if (onMount) {
      onMount();
    }
  };

  const handleEditorChange = (newValue: string | undefined): void => {
    if (onChange && newValue !== undefined) {
      onChange(newValue);
    }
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
    insertText: (text: string): void => {
      const editor = editorRef.current;
      const selection = editor?.getSelection();
      if (!editor || !selection) return;

      editor.executeEdits('sql-key-bar', [{ range: selection, text, forceMoveMarkers: true }]);
      editor.focus();
    }
  }));

  useEffect(() => {
    changeMetaProviderSetting(autocomplete);
  }, [autocomplete]);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.layout();
    }
  }, [selectedTabId]);

  useEffect(() => {
    return () => {
      editorRef.current?.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (monaco) {
      void (async () => {
        await setupLanguage(monaco, theme.editorTheme);
      })();
    }
  }, [monaco, theme.editorTheme]);

  return (
    <Box
      sx={{
        width: '100%',
        height: '100%'
      }}
    >
      <Editor
        height={editorHeight ?? '100%'}
        width='100%'
        theme={theme.editorTheme}
        language={light ? 'plaintext' : 'sql'}
        value={value}
        options={{
          ...editorConfig,
          readOnly,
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
    </Box>
  );
}
