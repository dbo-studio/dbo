import { isSqlDirty, isSqlEditor } from '@/core/sqlFiles/binding';
import { tools } from '@/core/utils';
import { indexedDBService } from '@/core/indexedDB/indexedDB.service';
import type { StateCreator } from 'zustand';
import type { TabQuerySlice, TabStore } from '../types';

const parseStoredQuery = (storedQuery: string): string => {
  if (tools.isValidJSON(storedQuery)) {
    const parsed: unknown = JSON.parse(storedQuery);
    if (typeof parsed === 'string') {
      return parsed;
    }
  }

  return storedQuery;
};

export const createTabQuerySlice: StateCreator<TabStore & TabQuerySlice, [], [], TabQuerySlice> = (set, get) => ({
  getQuery: (tabId?: string): string => {
    const tab = tabId ?? get().selectedTabId;
    if (!tab) return '';

    const storedQuery = indexedDBService.getTabQuery(tab);
    if (!storedQuery) return '';

    const record = get().tabs.find((item) => item.id === tab);
    return isSqlEditor(record) && record.file ? storedQuery : parseStoredQuery(storedQuery);
  },
  updateQuery: (query: string, tabId?: string): void => {
    const targetTabId = tabId ?? get().selectedTabId;
    if (!targetTabId) return;

    const tab = get().tabs.find((item) => item.id === targetTabId);
    if (!tab) return;
    indexedDBService.saveTabQuery(targetTabId, query);
    if (!isSqlEditor(tab)) return;
    const dirty = isSqlDirty(tab.file, query);
    if (!!tab.dirty !== dirty) {
      set({ tabs: get().tabs.map((item) => (item.id === tab.id ? { ...item, dirty } : item)) });
      // A clean binding must never point at a debounced older query after restart.
      if (!dirty && tab.file) void indexedDBService.flushTabQuery(tab.id);
    }
  },
  removeQuery: (tabId: string): void => {
    void indexedDBService.removeTabQuery(tabId);
  },
  clearStoredQueries: (): void => {
    void indexedDBService.clearTabQueries();
  }
});
