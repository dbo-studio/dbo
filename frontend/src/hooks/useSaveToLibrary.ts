import api from '@/api';
import { sqlFileName } from '@/core/sqlFiles/binding';
import { withEol } from '@/core/sqlFiles/encoding';
import locales from '@/locales';
import { sqlTab } from '@/store/tabStore/sqlDocuments';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { toast } from 'sonner';

/** Copies an editor tab into the connection's saved queries. A file gives the query its name and line endings. */
export const useSaveToLibrary = (): ((tabId?: string) => Promise<void>) => {
  const queryClient = useQueryClient();

  return useCallback(
    async (tabId) => {
      const tab = sqlTab(tabId);
      const query = tab ? useTabStore.getState().getQuery(tab.id) : '';
      if (!tab || !query) {
        toast.error(locales.empty_query);
        return;
      }
      try {
        await api.savedQueries.createSavedQuery({
          connectionId: Number(tab.connectionId),
          name: tab.file && sqlFileName(tab.file.path).replace(/\.sql$/i, ''),
          query: tab.file ? withEol(query, tab.file.eol) : query
        });
        await queryClient.invalidateQueries({ queryKey: ['savedQueries', tab.connectionId] });
        toast.success(locales.query_saved_successfully);
      } catch {
        toast.error(locales.save_failed);
      }
    },
    [queryClient]
  );
};
