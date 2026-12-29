import { openNodeTab } from '@/core/tree/openNodeTab';
import locales from '@/locales';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useSearchStore } from '@/store/searchStore/search.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import type { ConnectionType } from '@/types';
import { toast } from 'sonner';
import { searchCatalog, syncCatalog } from './catalog';
import type { SearchResult } from './types';

/** The one way any search result opens. `secondary` is Shift+Enter: an object's structure, a query copied. */
export async function openSearchResult(
  result: SearchResult,
  mode: 'primary' | 'secondary',
  switchConnection: (connection: ConnectionType) => Promise<void>
): Promise<void> {
  const current = useConnectionStore.getState().currentConnection();
  if (result.connectionId !== undefined && result.connectionId !== current?.id) {
    const target = useConnectionStore.getState().connections?.find((c) => c.id === result.connectionId);
    if (!target) return;
    await switchConnection(target);
    // The switch failed; opening now would run against the wrong database.
    if (useConnectionStore.getState().currentConnection()?.id !== target.id) return;
  }

  useSearchStore.getState().remember(result);

  switch (result.type) {
    case 'command':
      result.run();
      break;
    case 'query':
      if (mode === 'secondary') {
        await navigator.clipboard.writeText(result.query);
        toast.success(locales.copied);
      } else useTabStore.getState().addEditorTab(result.query, { forceNew: true });
      break;
    case 'object': {
      const structure = result.node.contextMenu?.find(
        (a) => a.type === 'tab' && ['object', 'object-detail'].includes(a.params.path as string)
      );
      useTreeStore.getState().setFocusedNodeId(result.node.id);
      openNodeTab(mode === 'secondary' && structure ? { ...result.node, action: structure } : result.node);
      break;
    }
    case 'column': {
      const connectionId = result.connectionId as number;
      await syncCatalog(connectionId);
      const { hits } = await searchCatalog(
        connectionId,
        { terms: [result.table.toLowerCase()], types: ['table', 'view', 'materializedview'] },
        1
      );
      if (!hits[0]) return;
      useSearchStore.getState().setFocusColumn({ nodeId: hits[0].node.id, column: result.column });
      openNodeTab(hits[0].node);
    }
  }
}
