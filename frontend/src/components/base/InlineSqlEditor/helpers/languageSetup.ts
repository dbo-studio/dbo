import type * as Monaco from 'monaco-editor';
import { completionService } from './inlineCompletionProvider';

let registered = false;

export function registerConditionCompletions(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: [' ', '(', ','],
    provideCompletionItems: completionService
  });
}
