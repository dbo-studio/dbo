import api from '@/api';
import type { TreeSearchResponseType } from '@/api/tree/types';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useDebounceValue } from 'usehooks-ts';

const SEARCH_DEBOUNCE_MS = 250;

type TreeSearchState = {
  data: TreeSearchResponseType | undefined;
  /** True while the latest typed term has not produced server results yet. */
  isSearching: boolean;
  /** Nodes the current term found; empty while the results on screen belong to an earlier term. */
  hitIds: ReadonlySet<string>;
  /** Searches the database server itself; set when the stored names may not hold everything. */
  searchServer: (() => void) | undefined;
};

const NO_HITS: ReadonlySet<string> = new Set();

/** Server-side name search across the whole tree, including folders the user never opened. */
export function useTreeSearch(connectionId: number | undefined, term: string): TreeSearchState {
  const trimmed = term.trim();
  const [debounced] = useDebounceValue(trimmed, SEARCH_DEBOUNCE_MS);

  const qc = useQueryClient();
  const isReloading = useTreeStore((s) => !!s.loading[connectionId ?? 0]);

  // A reloaded tree means something was created, renamed or dropped; cached hits would still show the old names.
  useEffect(() => {
    if (!isReloading) void qc.invalidateQueries({ queryKey: ['treeSearch', connectionId] });
  }, [isReloading, connectionId, qc]);

  const [serverTerm, setServerTerm] = useState<string>();
  const server = debounced.length > 0 && serverTerm === debounced;

  const query = useQuery({
    queryKey: ['treeSearch', connectionId, debounced, server],
    queryFn: () =>
      api.tree.searchTree({ connectionId: connectionId ?? 0, query: debounced, server: server || undefined }),
    enabled: Boolean(connectionId) && debounced.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000
  });

  const isSettled = debounced === trimmed && !query.isPlaceholderData;
  const hitIds = useMemo(
    () => (isSettled && query.data ? new Set(query.data.results.map((hit) => hit.node.id)) : NO_HITS),
    [isSettled, query.data]
  );

  if (!trimmed) return { data: undefined, isSearching: false, hitIds: NO_HITS, searchServer: undefined };

  const isSearching = debounced !== trimmed || query.isFetching;
  const mayHoldMore = query.data?.indexed && (query.data.partial || query.data.results.length === 0);

  return {
    data: query.data,
    isSearching,
    hitIds,
    searchServer: mayHoldMore && !isSearching ? (): void => setServerTerm(debounced) : undefined
  };
}
