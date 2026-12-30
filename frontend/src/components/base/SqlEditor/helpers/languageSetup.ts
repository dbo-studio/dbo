import type * as Monaco from 'monaco-editor';
import { completionService, resolveCompletion } from './completionService';
import { hoverService } from './hoverService';
import { quickFixService } from './quickFixService';
import { registerInlineAIProvider } from './registerInlineAIProvider';

let registered = false;

export function registerSqlCompletions(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: [' ', '.', '"', '`'],
    provideCompletionItems: completionService,
    resolveCompletionItem: resolveCompletion
  });
  monaco.languages.registerCodeActionProvider('sql', { provideCodeActions: quickFixService });
  monaco.languages.registerHoverProvider('sql', { provideHover: hoverService });

  registerInlineAIProvider(monaco, 'sql');
}
