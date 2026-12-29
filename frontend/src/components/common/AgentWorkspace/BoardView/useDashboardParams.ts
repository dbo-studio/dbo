import { useState } from 'react';

const PREFIX = 'filter.';
type Values = Record<string, string>;

function readValues(boardId?: number): Values {
  const search = new URLSearchParams(window.location.search);
  if (boardId !== undefined && search.get('dashboard') !== String(boardId)) return {};
  return Object.fromEntries(
    [...search].filter(([name]) => name.startsWith(PREFIX)).map(([name, value]) => [name.slice(PREFIX.length), value])
  );
}

// Only applied inputs belong in a link. Draft text and share credentials stay in memory.
export function useDashboardParams(boardId?: number) {
  const [applied, setApplied] = useState(() => readValues(boardId));
  const [draft, setDraft] = useState<Values>({});
  const apply = (next: Values): void => {
    const url = new URL(window.location.href);
    for (const key of [...url.searchParams.keys()]) if (key.startsWith(PREFIX)) url.searchParams.delete(key);
    if (boardId !== undefined) {
      if (Object.keys(next).length) url.searchParams.set('dashboard', String(boardId));
      else url.searchParams.delete('dashboard');
    }
    for (const [key, value] of Object.entries(next)) url.searchParams.set(PREFIX + key, value);
    window.history.replaceState(window.history.state, '', url);
    setApplied(next);
  };
  return { draft, setDraft, applied, apply };
}
