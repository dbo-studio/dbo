import api from '@/api';
import { searchCatalog, syncCatalog } from '@/core/search/catalog';
import { parseQuery } from '@/core/search/grammar';
import { buildIndex, queryIndex } from '@/core/search/matcher';
import { openSearchResult } from '@/core/search/openSearchResult';
import type { CatalogHit, SearchResult } from '@/core/search/types';
import { useCurrentConnection } from '@/hooks/useCurrentConnection';
import { useSwitchConnection } from '@/hooks/useSwitchConnection';
import locales from '@/locales';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useSearchStore } from '@/store/searchStore/search.store';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useMemo, useState } from 'react';
import { useCommands, useFileCommands } from './useCommands';

export const SEARCH_TABS = ['all', 'objects', 'columns', 'queries', 'actions'] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];

export type SearchItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: SearchResult['icon'];
  /** "Show more" keeps the popup open. */
  keepOpen?: boolean;
  run: (mode: 'primary' | 'secondary') => void;
};

const PAGE = 8;
const MORE = 50;
const MAX_FILES = 20;

export function useSearchItems(query: string, tab: SearchTab): { items: SearchItem[]; stale: boolean } {
  const current = useCurrentConnection();
  const connections = useConnectionStore((s) => s.connections);
  const commands = useCommands();
  const recents = useSearchStore((s) => s.recents);
  const { switchConnection } = useSwitchConnection();
  const text = useDeferredValue(query);
  const parsed = useMemo(() => parseQuery(text), [text]);
  const [more, setMore] = useState({ text: '', objects: 0, columns: 0, queries: 0 });
  const extra = useMemo(() => (more.text === text ? more : { text, objects: 0, columns: 0, queries: 0 }), [more, text]);

  const target = parsed.connection
    ? connections?.find((c) => c.name.toLowerCase().includes(parsed.connection as string))
    : current;
  const scope = parsed.mode === 'all' ? tab : parsed.mode;
  const searching = parsed.terms.length > 0 || !!parsed.kind || !!parsed.connection;
  const files = useFileCommands(text.trim().length >= 2);
  const shows = (section: SearchTab): boolean => scope === 'all' || scope === section;

  const catalog = useQuery({
    queryKey: ['search-catalog', target?.id],
    queryFn: () => syncCatalog(target?.id as number),
    enabled: !!target,
    gcTime: 0,
    // Cheap while nothing changed, and it picks up a schema change made moments ago.
    refetchInterval: (q) => (q.state.data?.complete ? 3000 : 1000)
  });

  const objectLimit = PAGE + extra.objects;
  const currentId = current?.id;
  // Objects opened before rank higher.
  const boosts = Object.fromEntries(
    (recents[String(target?.id)] ?? []).flatMap((r) => (r.type === 'object' ? [[r.node.id, r.opens]] : []))
  );
  const wantsObjects = !!target && shows('objects') && parsed.kind !== 'column' && (searching || scope === 'objects');
  const objects = useQuery({
    queryKey: [
      'search-objects',
      target?.id,
      currentId,
      catalog.data?.version,
      catalog.data?.complete,
      parsed,
      objectLimit,
      boosts
    ],
    queryFn: async (): Promise<{ connectionId: number; hits: CatalogHit[]; total: number }> => {
      const connectionId = target?.id as number;
      // Until the connection is indexed, only the server knows its names.
      if (!catalog.data?.complete && connectionId === currentId && parsed.terms.length > 0) {
        const found = await api.tree.searchTree({ connectionId, query: parsed.terms.join(' '), limit: objectLimit });
        const hits = found.results.map((r) => ({ node: r.node, path: r.path.slice(1).map((p) => p.name) }));
        return { connectionId, hits, total: found.truncated ? hits.length + 1 : hits.length };
      }
      const types = parsed.kind ? [parsed.kind] : undefined;
      const found = await searchCatalog(connectionId, { terms: parsed.terms, types }, objectLimit, boosts);
      return { connectionId, hits: found.hits, total: found.total };
    },
    enabled: wantsObjects && !catalog.isPending,
    placeholderData: keepPreviousData,
    gcTime: 0
  });

  // Columns come from what the editor already loads for completion, until there is a column index.
  const wantsColumns =
    !!target &&
    shows('columns') &&
    (scope === 'columns' || parsed.kind === 'column' || (!parsed.kind && parsed.terms.some((t) => t.includes('.'))));
  const autocomplete = useQuery({
    queryKey: ['search-columns', target?.id],
    queryFn: () => api.query.autoComplete({ connectionId: target?.id as number }),
    enabled: wantsColumns,
    staleTime: 30_000
  });
  const columnIndex = useMemo(() => {
    const tables = Object.entries(autocomplete.data?.columns ?? {});
    return buildIndex({
      kinds: ['column'],
      ids: [''],
      paths: tables.map(([table]) => [table]),
      items: tables.flatMap(([, columns], t) => columns.map((column) => [column, 0, t]))
    });
  }, [autocomplete.data]);

  const wantsQueries = !!current && shows('queries') && (searching || scope === 'queries') && !parsed.kind;
  const wantsActions = shows('actions') && !parsed.kind && !parsed.connection;

  const savedQueries = useQuery({
    queryKey: ['search-saved', current?.id],
    queryFn: () => api.savedQueries.getSavedQueries({ connectionId: current?.id as number, count: 200 }),
    enabled: wantsQueries
  });

  const items = useMemo(() => {
    const open = (result: SearchResult): SearchItem['run'] => {
      return (mode) => void openSearchResult(result, mode, switchConnection);
    };
    const item = (result: SearchResult, group: string): SearchItem => ({
      id: `${group}:${result.key}`,
      group,
      label: result.label,
      hint: result.hint,
      icon: result.icon,
      run: open(result)
    });
    const showMore = (section: 'objects' | 'columns' | 'queries', group: string): SearchItem => ({
      id: `more:${section}`,
      group,
      label: locales.search_show_more,
      icon: 'plus',
      keepOpen: true,
      run: () => setMore({ ...extra, [section]: extra[section] + MORE })
    });

    const commandResults = commands.map((c): SearchResult & { group: string } => ({
      type: 'command',
      key: `command:${c.id}`,
      label: c.label,
      hint: c.hint,
      icon: c.icon,
      run: c.run,
      group: c.group
    }));
    const out: SearchItem[] = [];
    const matches = (label: string): boolean => parsed.terms.every((t) => label.toLowerCase().includes(t));
    // Not remembered as opened: the desktop app keeps its own list of recent files.
    const pushFiles = (limit: number): void => {
      const found = files.filter((f) => matches(`${f.label} ${f.hint ?? ''}`));
      out.push(...found.slice(0, limit).map((f) => ({ ...f, id: `${f.group}:${f.id}`, run: () => f.run() })));
    };

    if (!searching && wantsActions) pushFiles(PAGE);

    if (!searching && scope === 'all') {
      const opened = [...(recents[String(current?.id ?? 0)] ?? []), ...(current ? (recents['0'] ?? []) : [])];
      for (const recent of opened) {
        // A stored command has no function left; take the live one, if it still exists.
        const result = recent.type === 'command' ? commandResults.find((c) => c.key === recent.key) : recent;
        if (result) out.push(item(result, locales.search_group_recent));
      }
    }

    if (wantsObjects && objects.data) {
      const { connectionId, hits, total } = objects.data;
      const chip = connectionId === current?.id ? [] : [connections?.find((c) => c.id === connectionId)?.name];
      for (const { node, path } of hits) {
        out.push(
          item(
            {
              type: 'object',
              key: `object:${connectionId}:${node.id}`,
              label: node.name,
              hint: [...chip, ...path].join(' › '),
              icon: node.type === 'function' || node.type === 'procedure' ? 'sql' : 'sheet',
              connectionId,
              node
            },
            locales.command_group_objects
          )
        );
      }
      if (total > hits.length) out.push(showMore('objects', locales.command_group_objects));
    }

    if (wantsColumns && target) {
      const limit = PAGE + extra.columns;
      const { hits, total } = queryIndex(columnIndex, { terms: parsed.terms }, limit);
      for (const i of hits) {
        const [column, , t] = columnIndex.input.items[i] as [string, number, number];
        const table = columnIndex.input.paths[t][0];
        out.push(
          item(
            {
              type: 'column',
              key: `column:${target.id}:${table}.${column}`,
              label: column,
              hint: table,
              icon: 'sheet',
              connectionId: target.id,
              table,
              column
            },
            locales.search_group_columns
          )
        );
      }
      if (total > hits.length) out.push(showMore('columns', locales.search_group_columns));
    }

    if (current && wantsQueries) {
      const found = (savedQueries.data ?? []).filter((q) => matches(`${q.name} ${q.query}`));
      for (const q of found.slice(0, PAGE + extra.queries)) {
        out.push(
          item(
            {
              type: 'query',
              key: `query:${q.id}`,
              label: q.name,
              hint: q.query.slice(0, 80),
              icon: 'sql',
              connectionId: current.id,
              query: q.query
            },
            locales.search_group_queries
          )
        );
      }
      if (found.length > PAGE + extra.queries) out.push(showMore('queries', locales.search_group_queries));
    }

    if (wantsActions) {
      if (searching) pushFiles(MAX_FILES);
      for (const c of commandResults) {
        if (matches(`${c.label} ${c.hint ?? ''}`)) out.push(item(c, c.group));
      }
    }

    return out;
  }, [
    columnIndex,
    commands,
    connections,
    current,
    extra,
    files,
    objects.data,
    parsed,
    recents,
    savedQueries.data,
    scope,
    searching,
    switchConnection,
    target,
    wantsActions,
    wantsColumns,
    wantsObjects,
    wantsQueries
  ]);

  // Enter must not run a row that answers an older query.
  const stale = text !== query || (wantsObjects && (objects.isPlaceholderData || objects.isPending));

  return { items, stale };
}
