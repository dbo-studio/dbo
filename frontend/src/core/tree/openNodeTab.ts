import type { TreeNodeType } from '@/types/Tree';
import { openBottomPanel } from '@/core/bottomPanel';
import { useDataStore } from '@/store/dataStore/data.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { TabMode } from '@/core/enums';
import type { CollectionPanel } from '@/types/Tab';

/** Opens what a node's `tab` action points at. Shared by the tree and Search Everywhere. */
export function openNodeTab(node: TreeNodeType): void {
  const tabs = useTabStore.getState();

  switch (node.action.params.path) {
    case 'object':
      tabs.addObjectTab(node.action.title, node.id, node.action.name, TabMode.Object);
      break;
    case 'object-detail':
      tabs.addObjectTab(node.action.title, node.id, node.action.name, TabMode.ObjectDetail);
      break;
    case 'tool':
      // The CLI is the bottom-panel terminal, not a tab; other tools (Pub/Sub) are tabs.
      if (node.action.params.tool === 'cli') openBottomPanel('terminal');
      else tabs.addToolTab(node.action.params.tool as string, node.action.title);
      break;
    case 'browse': {
      const { panel, containerId } = node.action.params as {
        panel?: CollectionPanel | 'documents';
        containerId?: string;
      };
      if (panel && containerId) {
        // A collection's sub-pages: Documents is its browse tab, the rest are tabs of their own.
        const collection = containerId.slice(containerId.indexOf('/') + 1);
        if (panel === 'documents') tabs.addBrowseTab(collection, containerId);
        else tabs.addCollectionTab(containerId, panel, `${node.action.title} · ${collection}`);
      } else {
        tabs.addBrowseTab(node.name, node.id);
      }
      break;
    }
    case 'query': {
      // A server insight or a statement template: open the editor with it, and run it unless run is false.
      const store = useDataStore.getState();
      const query = node.action.params.query as string;
      if (node.action.params.run === false) store.insertQueryInEditor(query);
      else store.runQueryInEditor(query);
      break;
    }
    case 'data':
      tabs.addDataTab(node.action.params.table as string, node.id, node.action.params.editable as boolean);
      break;
  }
}
