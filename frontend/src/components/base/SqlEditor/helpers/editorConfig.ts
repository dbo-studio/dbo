import type { editor } from 'monaco-editor';

export const editorConfig: editor.IStandaloneEditorConstructionOptions = {
  tabSize: 2,
  contextmenu: false,
  renderValidationDecorations: 'on',
  accessibilitySupport: 'off',
  insertSpaces: true,
  autoClosingQuotes: 'always',
  detectIndentation: false,
  folding: false,
  automaticLayout: true,
  quickSuggestions: { other: true, comments: false, strings: true },
  // After a space or dot the list only offers: Enter breaks the line until a letter is typed.
  suggest: { selectionMode: 'whenQuickSuggestion' },
  wordBasedSuggestions: 'off',
  acceptSuggestionOnEnter: 'smart',
  tabCompletion: 'off',
  parameterHints: { enabled: false },
  minimap: {
    enabled: false
  },
  wordWrap: 'on',
  fixedOverflowWidgets: true,
  scrollBeyondLastLine: false,
  suggestFontSize: 12,
  padding: {
    top: 8,
    bottom: 8
  },
  renderLineHighlight: 'line',
  codeLens: false,
  scrollbar: {
    alwaysConsumeMouseWheel: false,
    verticalScrollbarSize: 8
  },
  fontSize: 14,
  fontFamily: "'JetBrains Mono', monospace",
  inlineSuggest: { enabled: true, mode: 'prefix' }
};
