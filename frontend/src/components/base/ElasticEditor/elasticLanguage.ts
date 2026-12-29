import type * as Monaco from 'monaco-editor';

export const ELASTIC_LANGUAGE = 'elastic';

/** What the open editor knows about its cluster. */
export type ElasticContext = { indices: string[]; fields: (index: string) => Promise<string[]> };

let context: ElasticContext | undefined;
let registered = false;

export const setElasticContext = (next: ElasticContext | undefined): void => {
  context = next;
};

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'HEAD'];
const APIS = '_search _count _mapping _settings _doc _bulk _update _alias _stats _refresh _analyze _validate/query _update_by_query _delete_by_query _reindex _msearch _mget _cat/indices _cat/shards _cat/nodes _cat/aliases _cluster/health _cluster/settings _tasks _index_template _snapshot'.split(' '); // prettier-ignore
const TERMS = 'query match match_all match_phrase multi_match term terms range exists prefix wildcard fuzzy ids bool must should must_not filter nested query_string aggs avg sum min max cardinality date_histogram histogram field size from sort _source gte gt lte lt order minimum_should_match calendar_interval highlight track_total_hits settings mappings properties type'.split(' '); // prettier-ignore

/** Requests with JSON bodies, and SQL statements: one language, because one editor takes both. */
export function registerElasticLanguage(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.register({ id: ELASTIC_LANGUAGE });
  monaco.languages.setLanguageConfiguration(ELASTIC_LANGUAGE, {
    comments: { lineComment: '#' },
    brackets: [
      ['{', '}'],
      ['[', ']']
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '"', close: '"', notIn: ['string'] }
    ]
  });
  monaco.languages.setMonarchTokensProvider(ELASTIC_LANGUAGE, {
    ignoreCase: true,
    tokenizer: {
      root: [
        [/^\s*(?:#|\/\/).*$/, 'comment'],
        [/^(\s*(?:GET|POST|PUT|DELETE|HEAD|PATCH))(\s+)([^\s{]+)/, ['keyword', 'white', 'entity.name.function']],
        [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'support'],
        [/"(?:[^"\\]|\\.)*"|'[^']*'/, 'string'],
        [/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/, 'constant'],
        [/\b(?:true|false|null)\b/, 'constant'],
        [/\b(?:select|from|where|group|by|order|having|limit|as|and|or|not|in|like|between|asc|desc|show|tables|columns|describe|explain|distinct)\b/, 'keyword'] // prettier-ignore
      ]
    }
  });

  monaco.languages.registerCompletionItemProvider(ELASTIC_LANGUAGE, {
    triggerCharacters: ['/', '"'],
    provideCompletionItems: async (model, position) => {
      const line = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const kinds = monaco.languages.CompletionItemKind;
      // Index names hold dashes and dots, which Monaco would take as the end of a word.
      const typed = /[\w.@-]*$/.exec(line)?.[0] ?? '';
      const items = (names: string[], kind: Monaco.languages.CompletionItemKind, detail: string, order: string) =>
        names.map((label) => ({
          label,
          kind,
          detail,
          insertText: label,
          sortText: `${order}${label}`,
          range: {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: position.column - typed.length,
            endColumn: position.column
          }
        }));

      if (/^\s*[a-z]*$/i.test(line)) {
        return { suggestions: items([...METHODS, 'SELECT', 'SHOW TABLES'], kinds.Keyword, '', '0') };
      }
      if (/^\s*(?:GET|POST|PUT|DELETE|HEAD)\s+\/?\S*$/i.test(line) && !line.includes('?')) {
        const first = !/\/[^/]*\//.test(line);
        return {
          suggestions: [
            ...(first ? items(context?.indices ?? [], kinds.Struct, 'index', '0') : []),
            ...items(APIS, kinds.Method, 'API', '1')
          ]
        };
      }
      if (/\bfrom\s+"?[\w.@-]*$/i.test(line)) {
        return { suggestions: items(context?.indices ?? [], kinds.Struct, 'index', '0') };
      }

      // In a body: the fields of the index named by the request above, then the query words.
      const above = model.findPreviousMatch(
        '^\\s*(?:GET|POST|PUT|DELETE)\\s+/?([^/\\s?]+)',
        position,
        true,
        false,
        null,
        true
      );
      const index = above?.matches?.[1];
      const known = index !== undefined && !index.startsWith('_');
      const fields = known ? ((await context?.fields(index)) ?? []) : [];
      return {
        suggestions: [...items(fields, kinds.Field, 'field', '0'), ...items(TERMS, kinds.Property, 'query', '1')]
      };
    }
  });
}
