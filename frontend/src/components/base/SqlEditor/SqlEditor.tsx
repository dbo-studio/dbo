import type { SqlEditorProps, SqlEditorRef } from '@/components/base/SqlEditor/types.ts';
import { getEditorFontFamily } from '@/core/fonts';
import { focusAssistant } from '@/hooks/useAiBridge';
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
import { setupLanguage } from '../CodeEditor/helpers/languageSetup.ts';
import { registerSqlCompletions } from './helpers/languageSetup.ts';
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
  onAiSelection
}: SqlEditorProps & { ref?: React.RefObject<SqlEditorRef | null> }): JSX.Element {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor>(null);
  const [mountedEditor, setMountedEditor] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const theme = useSettingStore((state) => state.theme);
  const monaco = useMonaco();
  const selectedTabId = useTabStore((state) => state.selectedTabId);

  useInlineAITrigger(mountedEditor);
  useSqlValidation(mountedEditor, value);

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

    editorInstance.onDidChangeModelContent(() => {
      const currentValue = editorInstance.getValue();
      if (onChange && currentValue !== (value?.toString() ?? '')) {
        onChange(currentValue);
      }
    });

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
      registerSqlCompletions(monaco);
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
        language='sql'
        value={value}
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
    </Box>
  );
}
