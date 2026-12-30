import type * as Monaco from 'monaco-editor';
import { completionService } from './completionService';
import { registerInlineAIProvider } from './registerInlineAIProvider';

let registered = false;

export function registerSqlCompletions(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: [' ', '.', '"', "'", '`'],
    provideCompletionItems: completionService
  });

  registerInlineAIProvider(monaco, 'sql');
}
