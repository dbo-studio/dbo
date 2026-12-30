import { connectionDriver } from '@/core/db/connectionAliases';
import type { AutoCompleteType } from '@/types';
import type * as Monaco from 'monaco-editor';
import { getConditionColumns } from '../../InlineSqlEditor/helpers/conditionContext';
import {
  CompletionItemInsertTextRule,
  CompletionItemKind,
  SQL_KEYWORDS,
  SQL_STATEMENTS,
  SQL_VALUE_KEYWORDS,
  sqlFunctionsFor
} from './constants';
import { columnDetails, columnHint, tableDetails } from './structureText';
import { isStructurePending, knownStructure, loadStructure, same } from './tableStructures';
import { getEditorMetadata, type EditorMetadata } from './editorMetadata';
import { parseSqlContext, RESERVED, type SqlQuery, type SqlTableRef } from './sqlContext';

/** How long the list waits for the keys that JOIN conditions come from. */
const JOIN_WAIT_MS = 1000;
/** The list moves past an item before this without reading its table. */
const RESOLVE_DELAY_MS = 150;

/** The table behind a suggestion, for its details. */
const tableOf = new WeakMap<Monaco.languages.CompletionItem, { metadata: EditorMetadata; name: string }>();

function quoteName(name: string, connectionType: string | undefined): string {
  const driver = connectionDriver(connectionType);
  // PostgreSQL folds bare names to lower case.
  const bare = driver === 'postgresql' ? /^[a-z_][a-z0-9_$]*$/ : /^[A-Za-z_][A-Za-z0-9_$]*$/;
  if (bare.test(name) && !RESERVED.has(name.toUpperCase())) return name;
  if (driver === 'mysql' || driver === 'clickhouse') return `\`${name.replaceAll('`', '``')}\``;
  if (driver === 'sqlserver') return `[${name.replaceAll(']', ']]')}]`;
  return `"${name.replaceAll('"', '""')}"`;
}

const catalogColumns = (catalog: AutoCompleteType, table: string): string[] =>
  catalog.columns[table] ?? Object.entries(catalog.columns).find(([name]) => same(name, table))?.[1] ?? [];

export function findCte(query: SqlQuery | undefined, name: string): SqlQuery | undefined {
  for (let scope = query; scope; scope = scope.parent) {
    const cte = [...scope.ctes].find(([cteName]) => same(cteName, name))?.[1];
    if (cte) return cte;
  }
  return undefined;
}

/** Columns of a table, or of the select list behind a CTE or subquery. `seen` stops recursive CTEs. */
function columnsOf(ref: SqlTableRef, scope: SqlQuery, catalog: AutoCompleteType, seen: SqlQuery[] = []): string[] {
  const query = ref.query ?? (ref.schema ? undefined : findCte(scope, ref.name));
  if (!query) return catalogColumns(catalog, ref.name);
  if (seen.includes(query)) return [];
  const names = query.outputs.flatMap((output) =>
    output === '*' ? query.tables.flatMap((table) => columnsOf(table, query, catalog, [...seen, query])) : [output]
  );
  return [...new Set(names)];
}

/** `o.customer_id = c.id` for the table being joined, from the foreign keys between it and the tables before it. */
function joinConditions(
  metadata: EditorMetadata,
  { tables }: SqlQuery,
  offset: number,
  quote: (name: string) => string
): string[] {
  const written = tables.filter(({ start }) => start < offset);
  const joined = written.pop();
  if (!joined) return [];

  const between = (from: SqlTableRef, to: SqlTableRef): string[] => {
    const keys = from.query ? undefined : knownStructure(metadata, from)?.foreignKeys;
    return (keys ?? [])
      .filter((key) => !to.query && same(key.refTable, to.name) && key.refColumns?.length === key.columns.length)
      .map((key) =>
        key.columns
          .map((column, index) => {
            const [left, right] = [from.alias ?? from.name, to.alias ?? to.name].map(quote);
            return `${left}.${quote(column)} = ${right}.${quote(key.refColumns[index])}`;
          })
          .join(' AND ')
      );
  };
  return [...new Set(written.toReversed().flatMap((ref) => [...between(joined, ref), ...between(ref, joined)]))];
}

/** Reads the focused table for the details next to the list. */
export async function resolveCompletion(
  item: Monaco.languages.CompletionItem,
  token: Monaco.CancellationToken
): Promise<Monaco.languages.CompletionItem> {
  const table = tableOf.get(item);
  if (!table) return item;
  if (isStructurePending(table.metadata, table)) {
    await new Promise((resolve) => window.setTimeout(resolve, RESOLVE_DELAY_MS));
    if (token.isCancellationRequested) return item;
  }
  const structure = await loadStructure(table.metadata, table);
  const documentation = structure && tableDetails(structure, table.name);
  return documentation ? { ...item, documentation } : item;
}

export const completionService = (
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
  trigger?: Monaco.languages.CompletionContext,
  _token?: Monaco.CancellationToken,
  mayWait = true
): Monaco.languages.ProviderResult<Monaco.languages.CompletionList> => {
  const none = { suggestions: [] };
  // The condition bar above the grid has its own suggestions.
  if (getConditionColumns(model)) return none;

  const metadata: EditorMetadata = getEditorMetadata(model);
  const { catalog, connectionType } = metadata;
  const context = parseSqlContext(model.getValue(), model.getOffsetAt(position), connectionType);
  if (!context || context.expects === 'nothing') return none;

  const { current, expects, qualifier, query } = context;
  // A space opens the list only where a table name or a join condition must follow.
  if (trigger?.triggerCharacter === ' ' && expects !== 'table' && !context.startsJoin) return none;
  // `FROM users u`: the list would otherwise turn a new alias into a keyword on Enter.
  if (context.mayBeAlias && current && current.text.length < 2) return none;

  const needsCatalog = expects === 'table' || expects === 'value';
  metadata.askedAt = metadata.loading && needsCatalog ? model.getOffsetAt(position) : undefined;

  const quoted = current?.kind === 'quoted';
  const start = current ? model.getPositionAt(current.start) : position;
  const end = current && quoted ? model.getPositionAt(current.end) : position;
  const range = {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: position.lineNumber,
    endColumn: end.lineNumber === position.lineNumber ? end.column : position.column
  };

  const suggestions: Monaco.languages.CompletionItem[] = [];
  let group = 0;
  /** Adds one group; groups rank in the order they are added. */
  const add = (items: Array<Omit<Monaco.languages.CompletionItem, 'range' | 'sortText'>>): void => {
    items.forEach((item, index) => {
      suggestions.push({ ...item, range, sortText: `${group}${String(index).padStart(6, '0')}` });
    });
    group += 1;
  };
  const quote = (name: string): string => {
    const text = quoteName(name, connectionType);
    if (!quoted || text !== name) return text;
    const mark = current.text[0];
    return `${mark}${name}${mark === '[' ? ']' : mark}`;
  };
  const addNames = (names: string[], kind: number, description: string): void =>
    add(
      names.map((name) => ({
        label: { label: name, description },
        kind,
        insertText: quote(name),
        ...(quoted ? { filterText: `${current.text[0]}${name}` } : {})
      }))
    );
  /** The type and keys of a column, once its table was read. */
  const aboutColumn = (
    table: SqlTableRef | undefined,
    name: string
  ): { detail?: string; documentation?: Monaco.IMarkdownString } => {
    const structure = table && !table.query ? knownStructure(metadata, table) : undefined;
    if (!structure || !table) return {};
    const hint = columnHint(structure, name);
    return {
      detail: hint ? `  ${hint}` : undefined,
      documentation: columnDetails(structure, table.name, name) ?? undefined
    };
  };
  const addWords = (words: readonly string[]): void => {
    if (quoted) return;
    add(
      words.map((word) => {
        const text = context.lowercase ? word.toLowerCase() : word;
        return { label: text, kind: CompletionItemKind.Keyword, insertText: text };
      })
    );
  };
  const addTables = (): void => {
    const first = suggestions.length;
    addNames(catalog.tables, CompletionItemKind.Struct, 'table');
    addNames(catalog.views, CompletionItemKind.Interface, 'view');
    [...catalog.tables, ...catalog.views].forEach((name, index) =>
      tableOf.set(suggestions[first + index], { metadata, name })
    );
  };
  const result = (): Monaco.languages.CompletionList => ({
    suggestions,
    // The next key asks again, now with the types.
    incomplete: metadata.loading || isReading
  });

  const tables: SqlTableRef[] = [];
  const ctes: string[] = [];
  for (let scope: SqlQuery | undefined = query; scope; scope = scope.parent) {
    tables.push(...scope.tables);
    ctes.push(...scope.ctes.keys());
  }

  const toRead = expects === 'value' ? tables.filter((ref) => isStructurePending(metadata, ref)) : [];
  const isReading = toRead.length > 0;
  const read = Promise.all(toRead.map((ref) => loadStructure(metadata, ref)));

  if (qualifier !== undefined) {
    const table = expects === 'table' ? undefined : tables.find((ref) => same(ref.alias ?? ref.name, qualifier));
    if (table) {
      add(
        columnsOf(table, query, catalog).map((name) => {
          const { detail, documentation } = aboutColumn(findCte(query, table.name) ? undefined : table, name);
          return {
            label: { label: name, detail, description: table.name || qualifier },
            kind: CompletionItemKind.Field,
            insertText: quote(name),
            documentation,
            ...(quoted ? { filterText: `${current.text[0]}${name}` } : {})
          };
        })
      );
      return result();
    }
    // The catalog holds the selected schema only, so another one gets no wrong names.
    const isSchema = catalog.schemas.some((name) => same(name, qualifier));
    const isDatabase = catalog.databases.some((name) => same(name, qualifier));
    if (
      isSchema ? !metadata.schema || same(metadata.schema, qualifier) : isDatabase && same(metadata.database, qualifier)
    ) {
      addTables();
    } else if (expects !== 'table') {
      addNames(catalogColumns(catalog, qualifier), CompletionItemKind.Field, qualifier);
    }
    return result();
  }

  if (expects === 'table') {
    addNames(ctes, CompletionItemKind.Struct, 'cte');
    addTables();
    addNames(catalog.schemas, CompletionItemKind.Module, 'schema');
    addNames(catalog.databases, CompletionItemKind.Module, 'database');
    return result();
  }

  if (expects === 'value') {
    if (context.startsJoin && isReading && mayWait) {
      const wait = new Promise((resolve) => window.setTimeout(resolve, JOIN_WAIT_MS));
      return Promise.race([read, wait]).then(() => completionService(model, position, trigger, undefined, false));
    }
    if (context.startsJoin && !quoted) {
      const conditions = joinConditions(metadata, query, current?.start ?? model.getOffsetAt(position), quote);
      add(conditions.map((text) => ({ label: text, kind: CompletionItemKind.Reference, insertText: text })));
      if (trigger?.triggerCharacter === ' ' && conditions.length === 0) return none;
    }
    const columns = tables.flatMap((table) =>
      columnsOf(table, query, catalog).map((name) => ({ name, owner: table.alias ?? table.name, table }))
    );
    const owners = new Map<string, number>();
    columns.forEach(({ name }) => owners.set(name, (owners.get(name) ?? 0) + 1));
    add(
      columns.map(({ name, owner, table }) => {
        const { detail, documentation } = aboutColumn(findCte(query, table.name) ? undefined : table, name);
        return {
          label: { label: name, detail, description: owner },
          kind: CompletionItemKind.Field,
          // The same column in two joined tables needs its table.
          insertText: (owners.get(name) ?? 0) > 1 && owner ? `${quote(owner)}.${quote(name)}` : quote(name),
          filterText: quoted ? `${current.text[0]}${name}` : name,
          documentation
        };
      })
    );
    addNames(
      tables.flatMap((table) => table.alias ?? (table.name || [])),
      CompletionItemKind.Struct,
      'table'
    );
    if (!quoted) {
      add(
        sqlFunctionsFor(connectionType).map(({ name, args }) => {
          const text = context.lowercase ? name.toLowerCase() : name;
          // ClickHouse function names are case-sensitive.
          const label = name === name.toUpperCase() ? text : name;
          return {
            label: { label, detail: `(${args})` },
            kind: CompletionItemKind.Function,
            insertText: args ? `${label}($0)` : `${label}()`,
            insertTextRules: CompletionItemInsertTextRule.InsertAsSnippet
          };
        })
      );
    }
    addWords(SQL_VALUE_KEYWORDS);
    // Before FROM is written, `users.` still leads to its columns.
    if (tables.length === 0) addTables();
    return result();
  }

  if (expects === 'statement') addWords(SQL_STATEMENTS);
  else addWords(SQL_KEYWORDS);
  return result();
};
