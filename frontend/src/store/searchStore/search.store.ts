import type { SearchResult } from '@/core/search/types';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Recent = SearchResult & { opens: number };

type SearchState = {
  /** Most recently opened first, per connection ("0" without one). */
  recents: Record<string, Recent[]>;
  /** A column the next grid of this node should scroll to. */
  focusColumn: { nodeId: string; column: string } | null;
  remember: (result: SearchResult) => void;
  setFocusColumn: (focusColumn: SearchState['focusColumn']) => void;
  /** Drops the recents of one connection, or all of them: they hold names and query text. */
  forget: (connectionId?: number) => void;
};

const MAX_RECENTS = 10;

export const useSearchStore = create<SearchState>()(
  persist(
    (set) => ({
      recents: {},
      focusColumn: null,
      remember: (result): void => {
        set((state) => {
          const scope = String(result.connectionId ?? 0);
          const list = state.recents[scope] ?? [];
          const opens = (list.find((r) => r.key === result.key)?.opens ?? 0) + 1;
          const next = [{ ...result, opens }, ...list.filter((r) => r.key !== result.key)].slice(0, MAX_RECENTS);
          return { recents: { ...state.recents, [scope]: next } };
        });
      },
      forget: (connectionId): void => {
        set((state) => ({
          recents:
            connectionId === undefined
              ? {}
              : Object.fromEntries(Object.entries(state.recents).filter(([scope]) => scope !== String(connectionId)))
        }));
      },
      setFocusColumn: (focusColumn): void => {
        set({ focusColumn });
      }
    }),
    { name: 'search', partialize: (state) => ({ recents: state.recents }) }
  )
);
