import { shikiToMonaco } from '@shikijs/monaco';
import type * as Monaco from 'monaco-editor';
import { createHighlighter } from 'shiki/bundle/web';
import { themes } from '../../SqlEditor/helpers/constants';

const langs = ['sql', 'json', 'html', 'yml', 'markdown', 'javascript'];

let setupPromise: Promise<void> | null = null;

/** Shared by every editor: a second shikiToMonaco call would wrap Monaco again and reset the theme. */
export const setupLanguage = async (monaco: typeof Monaco, theme: string) => {
  if (!setupPromise) {
    setupPromise = (async () => {
      const highlighter = await createHighlighter({ themes, langs });

      // Monaco loads its own grammars lazily; one that arrives after Shiki's would replace it and drop the colors.
      for (const lang of langs) {
        monaco.languages.registerTokensProviderFactory(lang, { create: () => null });
      }

      shikiToMonaco(highlighter, monaco);
    })().catch((error: unknown) => {
      setupPromise = null;
      throw error;
    });
  }

  await setupPromise;
  monaco.editor.setTheme(theme);
};
