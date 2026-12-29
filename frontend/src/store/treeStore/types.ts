import { TreeNodeType } from '@/types/Tree';

export type TreeIndexProgress = { done: number; total: number };

export type TreeStore = {
  tree: Record<string, TreeNodeType>;
  expandedNodes: Record<string, string[]>;
  loadedParentIds: Record<string, string[]>;
  focusedNodeId: Record<string, string | undefined>;
  /** Nodes pinned above the tree, per connection (snapshots without children; the real node stays in the tree). */
  pinnedNodes: Record<string, TreeNodeType[]>;
  /** Connections whose tree is being read from the root down. */
  loading: Record<string, boolean>;
  /** Connections whose object names are being indexed for search. */
  indexing: Record<string, TreeIndexProgress | undefined>;
  treeError: Error | undefined;

  setTree: (tree: TreeNodeType | null) => void;
  getTree: () => TreeNodeType | null;
  expandNode: (nodeId: string) => void;
  collapseNode: (nodeId: string) => void;
  isNodeExpanded: (nodeId: string) => boolean;
  setFocusedNodeId: (nodeId: string | undefined) => void;
  getFocusedNodeId: () => string | undefined;
  clearFocusedNodeIdForConnection: (connectionId: string | number) => void;
  setNodeChildren: (connectionId: number, nodeId: string, children: TreeNodeType[]) => void;
  addLoadedParentId: (parentId: string) => void;
  pinNodes: (nodes: TreeNodeType[]) => void;
  unpinNodes: (nodeIds: string[], connectionId?: number) => void;
  renamePinned: (nodeId: string, oldName: string, newName: string, connectionId: number) => void;
  reloadTree: (fromCache: boolean) => Promise<void>;
  /** Drops whatever is still loading for a connection that is being closed. */
  cancelLoads: (connectionId: number) => void;
  setIndexing: (connectionId: number, progress: TreeIndexProgress | undefined) => void;
  reset: () => void;
};
