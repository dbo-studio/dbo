import { useSettingStore } from '@/store/settingStore/setting.store.ts';
import locales from '@/locales';
import Editor, { useMonaco, type OnMount } from '@monaco-editor/react';
import { Box, CircularProgress } from '@mui/material';
import { KeyCode, KeyMod } from 'monaco-editor';
import { useEffect, type JSX } from 'react';
import { registerMongoCompletions } from '../MongoEditor/mongoCompletions';
import { setConditionContext } from './helpers/dbMetaProvider';
import { inlineEditorConfig } from './helpers/editorConfig';
import { setupLanguage } from './helpers/languageSetup';
import { InlineSqlEditorStyled } from './InlineSqlEditor.styled';
import type { ConditionSqlEditorProps } from './types';

export default function InlineSqlEditor({
  columns,
  language = 'sql',
  placeholder,
  value,
  onChange,
  onBlur,
  onEnter
}: ConditionSqlEditorProps): JSX.Element {
  const monaco = useMonaco();
  const theme = useSettingStore((state) => state.theme);

  useEffect(() => {
    if (!columns) return;
    setConditionContext(columns);

    return () => {
      setConditionContext(undefined);
    };
  }, [columns]);

  useEffect(() => {
    if (monaco) {
      registerMongoCompletions(monaco);
      void (async () => {
        await setupLanguage(monaco, theme.editorTheme);
      })();
    }
  }, [monaco, theme.editorTheme]);

  const handleEditorDidMount: OnMount = (editorInstance) => {
    editorInstance.addCommand(
      KeyCode.Enter,
      () => {
        onEnter?.(editorInstance.getValue());
      },
      '!suggestWidgetVisible'
    );

    // A one-line filter has no use for Monaco's command palette (F1, Cmd/Ctrl+Shift+P).
    editorInstance.addCommand(KeyCode.F1, () => undefined);
    editorInstance.addCommand(KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyP, () => undefined);

    // Single line only. A newline can still arrive (paste, Shift+Enter, or Enter
    // when the command above does not fire): flatten it, and treat a typed newline
    // as Enter.
    editorInstance.onDidChangeModelContent((event) => {
      const current = editorInstance.getValue();
      if (!/\r?\n/.test(current)) {
        return;
      }

      const typedEnter = event.changes.length === 1 && /^\r?\n\s*$/.test(event.changes[0].text);
      const flat = typedEnter ? current.replace(/\r?\n[ \t]*/g, '') : current.replace(/\s*\r?\n\s*/g, ' ');
      editorInstance.setValue(flat);
      editorInstance.setPosition({ lineNumber: 1, column: flat.length + 1 });
      if (typedEnter) {
        onEnter?.(flat);
      }
    });

    editorInstance.onDidBlurEditorText(() => {
      const currentValue = editorInstance.getValue();
      if (currentValue && currentValue !== value.toString()) {
        onBlur?.(currentValue);
      }
    });
  };

  return (
    <InlineSqlEditorStyled>
      <Editor
        height='100%'
        width='100%'
        theme={theme.editorTheme}
        language={language}
        value={value}
        options={{
          ...inlineEditorConfig,
          // The SQL bar suggests on demand; Mongo filters are short enough to suggest as you type.
          ...(language === 'json' ? { quickSuggestions: true, suggestOnTriggerCharacters: true } : {}),
          placeholder: placeholder
        }}
        onMount={handleEditorDidMount}
        onChange={(v) => onChange?.(v ?? '')}
        loading={
          <Box sx={{ p: 2 }}>
            <CircularProgress aria-label={locales.loading} />
          </Box>
        }
      />
    </InlineSqlEditorStyled>
  );
}
