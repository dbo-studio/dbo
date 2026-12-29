import { isElasticDriver, isMongoDriver, isRedisDriver } from '@/core/db/connectionAliases';
import { TabMode } from '@/core/enums';
import locales from '@/locales';
import { useTabStore } from '@/store/tabStore/tab.store';
import type { AiContextType, AutoCompleteType, ConnectionType } from '@/types';
import { editor } from 'monaco-editor';

export type ContextOptionKind = 'query' | 'selection' | 'table' | 'view' | 'connection';

export type ContextOption = {
  kind: ContextOptionKind;
  label: string;
  /** Text sent for query / selection options. */
  text?: string;
  attached: boolean;
  /** Group title when it is not the kind's own: a MongoDB table is a collection, a Redis one a database. */
  group?: string;
  connection?: ConnectionType;
};

export const CONTEXT_GROUP_LABEL: Record<ContextOptionKind, string> = {
  query: locales.ai_context_group_editor,
  selection: locales.ai_context_group_editor,
  table: locales.ai_context_group_tables,
  view: locales.ai_context_group_views,
  connection: locales.ai_context_group_connections
};

/** The title of the group that holds an option. */
export const groupOf = (option: ContextOption): string => option.group ?? CONTEXT_GROUP_LABEL[option.kind];

/** What the connection calls the things a chat can attach in place of tables. */
export function tableGroupLabel(connectionType: string | undefined): string {
  if (isMongoDriver(connectionType)) return locales.ai_context_group_collections;
  if (isElasticDriver(connectionType)) return locales.es_indices;
  if (isRedisDriver(connectionType)) return locales.ai_context_group_databases;
  return CONTEXT_GROUP_LABEL.table;
}

function editorSelection(): string {
  for (const instance of editor.getEditors()) {
    const selection = instance.getSelection();
    const model = instance.getModel();
    if (selection && !selection.isEmpty() && model) {
      return model.getValueInRange(selection);
    }
  }

  return '';
}

function activeQuery(): string {
  const tab = useTabStore.getState().selectedTab();
  return tab?.mode === TabMode.Query ? useTabStore.getState().getQuery(tab.id).trim() : '';
}

/** Everything the user can attach, filtered by the search text. */
export function buildContextOptions(
  autocomplete: AutoCompleteType | undefined,
  context: AiContextType,
  search: string,
  tablesGroup?: string,
  connections: ConnectionType[] = [],
  currentConnectionId?: string | number
): ContextOption[] {
  const needle = search.trim().toLowerCase();
  const options: ContextOption[] = [];

  const query = activeQuery();
  if (query) {
    options.push({ kind: 'query', label: 'query', text: query, attached: Boolean(context.querySnippet) });
  }

  const selection = editorSelection().trim();
  if (selection) {
    options.push({ kind: 'selection', label: 'selection', text: selection, attached: Boolean(context.selectedQuery) });
  }

  if (autocomplete) {
    options.push(
      ...autocomplete.tables.map((label) => ({
        kind: 'table' as const,
        label,
        attached: context.tables.includes(label),
        group: tablesGroup
      })),
      ...autocomplete.views.map((label) => ({ kind: 'view' as const, label, attached: context.views.includes(label) }))
    );
  }

  options.push(
    ...connections.map((connection) => ({
      kind: 'connection' as const,
      label: connection.name,
      attached: Number(currentConnectionId) === connection.id,
      connection
    }))
  );

  return options.filter((option) => option.label.toLowerCase().includes(needle));
}

/** Chips from another database do not belong after the user switches connection. */
export function contextAfterConnectionPick(context: AiContextType, input: string): AiContextType {
  return {
    ...context,
    input,
    database: undefined,
    schema: undefined,
    tables: [],
    views: [],
    querySnippet: '',
    selectedQuery: undefined,
    queryResultSummary: undefined,
    objectDefinition: undefined
  };
}

function toggled(names: string[], option: ContextOption): string[] {
  if (option.attached) return names.filter((name) => name !== option.label);

  return names.includes(option.label) ? names : [...names, option.label];
}

/** The context with the option attached, or detached when it already was. */
export function toggleContextOption(context: AiContextType, option: ContextOption): AiContextType {
  switch (option.kind) {
    case 'table':
      return {
        ...context,
        tables: toggled(context.tables, option)
      };
    case 'view':
      return {
        ...context,
        views: toggled(context.views, option)
      };
    case 'query':
      return { ...context, querySnippet: option.attached ? '' : option.text };
    case 'selection':
      return { ...context, selectedQuery: option.attached ? undefined : option.text };
    case 'connection':
      return context;
  }
}
