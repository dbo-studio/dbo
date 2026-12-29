import api from '@/api';
import { getTree } from '@/api/tree';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import type { TreeNodeType } from '@/types/Tree';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

import { mergeTree, refreshPins, treeIds } from './mergeTree';
import type { TreeIndexProgress, TreeStore } from './types';

const getCurrentConnectionId = (): number | undefined => {
  const connectionStore = useConnectionStore.getState();
  return connectionStore.currentConnectionId ? Number(connectionStore.currentConnectionId) : undefined;
};

/** Grows when a connection's tree is reloaded or closed: a load that began before is dropped when it answers. */
const requestIds = new Map<number, number>();
/** The newest load of each node, so an older answer never replaces a newer one. */
const nodeLoads = new Map<string, number>();

/** Call when a load starts; the returned function says whether its result may still be written. */
export const startTreeLoad = (connectionId: number, nodeId: string): (() => boolean) => {
  const requestId = requestIds.get(connectionId) ?? 0;
  requestIds.set(connectionId, requestId);
  const key = `${connectionId}:${nodeId}`;
  const load = (nodeLoads.get(key) ?? 0) + 1;
  nodeLoads.set(key, load);
  return () => requestIds.get(connectionId) === requestId && nodeLoads.get(key) === load;
};

const dropTreeLoads = (connectionId: number): void => {
  requestIds.set(connectionId, (requestIds.get(connectionId) ?? 0) + 1);
};

export const useTreeStore: UseBoundStore<StoreApi<TreeStore>> = create<TreeStore>()(
  devtools(
    persist(
      (set, get) => ({
        tree: {},
        expandedNodes: {},
        loadedParentIds: {},
        focusedNodeId: {},
        pinnedNodes: {},
        loading: {},
        indexing: {},
        treeError: undefined,

        pinNodes: (nodes: TreeNodeType[]): void => {
          const connection = getCurrentConnectionId();
          if (!connection) return;
          set((state) => {
            const current = state.pinnedNodes[connection] ?? [];
            const added = nodes
              .filter((node) => !current.some((p) => p.id === node.id))
              .map((node) => ({ ...node, children: [] }));
            return { pinnedNodes: { ...state.pinnedNodes, [connection]: [...current, ...added] } };
          });
        },

        unpinNodes: (nodeIds: string[], connectionId?: number): void => {
          const connection = connectionId ?? getCurrentConnectionId();
          if (!connection) return;
          set((state) => ({
            pinnedNodes: {
              ...state.pinnedNodes,
              [connection]: (state.pinnedNodes[connection] ?? []).filter((n) => !nodeIds.includes(n.id))
            }
          }));
        },

        // Node ids end with the object name, so a rename keeps the pin by rewriting that suffix.
        renamePinned: (nodeId: string, oldName: string, newName: string, connection: number): void => {
          if (!nodeId.endsWith(oldName) || !get().pinnedNodes[connection]?.some((node) => node.id === nodeId)) return;
          const newId = nodeId.slice(0, -oldName.length) + newName;
          set((state) => ({
            pinnedNodes: {
              ...state.pinnedNodes,
              [connection]: (state.pinnedNodes[connection] ?? []).map((n) =>
                n.id === nodeId ? { ...n, id: newId, name: newName } : n
              )
            }
          }));
        },

        setTree: (tree: TreeNodeType | null): void => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return;

          set({ tree: { ...get().tree, [currentConnection]: tree } }, undefined, 'setTree');
        },

        getTree: (): TreeNodeType | null => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return null;

          return get().tree[currentConnection] || null;
        },

        expandNode: (nodeId: string): void => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return;

          set(
            {
              expandedNodes: {
                ...get().expandedNodes,
                [currentConnection]: [...(get().expandedNodes[currentConnection] || []), nodeId]
              }
            },
            undefined,
            'expandNode'
          );
        },

        // Collapsing only hides the node: descendants keep their expanded state (restored on re-expand, like VS Code)
        // and stay registered for reload, so a tree refresh never silently drops already-opened folders.
        collapseNode: (nodeId: string): void => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return;

          set(
            (state) => ({
              expandedNodes: {
                ...state.expandedNodes,
                [currentConnection]: (state.expandedNodes[currentConnection] || []).filter((id) => id !== nodeId)
              }
            }),
            undefined,
            'collapseNode'
          );
        },

        isNodeExpanded: (nodeId: string): boolean => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return false;

          return get().expandedNodes[currentConnection]?.includes(nodeId) || false;
        },

        setFocusedNodeId: (nodeId: string | undefined): void => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return;

          set(
            {
              focusedNodeId: {
                ...get().focusedNodeId,
                [currentConnection]: nodeId
              }
            },
            undefined,
            'setFocusedNodeId'
          );
        },

        getFocusedNodeId: (): string | undefined => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return undefined;

          return get().focusedNodeId[currentConnection];
        },

        clearFocusedNodeIdForConnection: (connectionId: string | number): void => {
          const key = String(connectionId);
          if (!(key in get().focusedNodeId)) return;

          const next = { ...get().focusedNodeId };
          delete next[key];
          set({ focusedNodeId: next }, undefined, 'clearFocusedNodeIdForConnection');
        },

        addLoadedParentId: (parentId: string): void => {
          const currentConnection = getCurrentConnectionId();
          if (!currentConnection) return;

          set((state) => {
            const loaded = state.loadedParentIds[currentConnection] || [];
            if (loaded.includes(parentId)) return state;

            return {
              loadedParentIds: {
                ...state.loadedParentIds,
                [currentConnection]: [...loaded, parentId]
              }
            };
          });
        },

        setNodeChildren: (connectionId: number, nodeId: string, children: TreeNodeType[]): void => {
          const updateNodeChildren = (node: TreeNodeType): TreeNodeType => {
            if (node.id === nodeId) {
              return { ...node, children };
            }

            if (!node.children?.length) {
              return node;
            }

            return {
              ...node,
              children: node.children.map(updateNodeChildren)
            };
          };

          set(
            (state) => {
              const tree = state.tree[connectionId];
              if (!tree) return state;

              return {
                tree: { ...state.tree, [connectionId]: updateNodeChildren(tree) },
                pinnedNodes: refreshPins(state.pinnedNodes, connectionId, children)
              };
            },
            undefined,
            'setNodeChildren'
          );
        },

        // Everything visible stays on screen while this runs: all opened levels are read side by side, then
        // swapped in with one write.
        reloadTree: async (fromCache: boolean): Promise<void> => {
          const connectionId = getCurrentConnectionId();
          if (!connectionId) return;

          dropTreeLoads(connectionId);
          const isCurrent = startTreeLoad(connectionId, '');
          set((state) => ({ loading: { ...state.loading, [connectionId]: true }, treeError: undefined }));

          const parentIds = get().loadedParentIds[connectionId] ?? [];
          const levels = new Map<string, TreeNodeType[]>();
          let failed = false;

          const loadLevels = (): Promise<unknown> =>
            Promise.all(
              parentIds.map(async (parentId) => {
                const isNewest = startTreeLoad(connectionId, parentId);
                try {
                  const level = await api.tree.getTree({ parentId, connectionId, fromCache });
                  if (level?.children && isNewest()) levels.set(parentId, level.children);
                } catch (error) {
                  failed = true;
                  console.error(`Failed to reload children for node ${parentId}:`, error);
                }
              })
            );

          try {
            const hadTree = Boolean(get().tree[connectionId]);
            const opened = hadTree ? loadLevels() : undefined;
            const root = await getTree({ parentId: null, connectionId, fromCache });
            if (!root || !isCurrent()) return;

            if (!hadTree) set((state) => ({ tree: { ...state.tree, [connectionId]: root } }), undefined, 'setTree');
            await (opened ?? loadLevels());
            if (!isCurrent()) return;

            set(
              (state) => {
                const tree = mergeTree(root, state.tree[connectionId], levels);
                const present = treeIds(tree);
                return {
                  tree: { ...state.tree, [connectionId]: tree },
                  pinnedNodes: refreshPins(state.pinnedNodes, connectionId, [...levels.values()].flat()),
                  // Folders that are gone need no further reads; after a failure "gone" is not certain.
                  loadedParentIds: failed
                    ? state.loadedParentIds
                    : {
                        ...state.loadedParentIds,
                        [connectionId]: (state.loadedParentIds[connectionId] ?? []).filter((id) => present.has(id))
                      }
                };
              },
              undefined,
              'reloadTree'
            );
          } catch (error) {
            console.error('Failed to reload tree:', error);
            if (isCurrent() && getCurrentConnectionId() === connectionId) set({ treeError: error as Error });
          } finally {
            if (isCurrent()) set((state) => ({ loading: { ...state.loading, [connectionId]: false } }));
          }
        },

        cancelLoads: (connectionId: number): void => {
          dropTreeLoads(connectionId);
          set((state) => ({
            loading: { ...state.loading, [connectionId]: false },
            indexing: { ...state.indexing, [connectionId]: undefined }
          }));
        },

        setIndexing: (connectionId: number, progress: TreeIndexProgress | undefined): void => {
          set((state) => ({ indexing: { ...state.indexing, [connectionId]: progress } }));
        },

        reset: (): void => {
          [...requestIds.keys()].forEach(dropTreeLoads);
          set(
            {
              tree: {},
              expandedNodes: {},
              loadedParentIds: {},
              focusedNodeId: {},
              loading: {},
              indexing: {},
              treeError: undefined
            },
            undefined,
            'reset'
          );
        }
      }),
      {
        name: 'tree',
        skipHydration: true,
        partialize: (state) => ({
          expandedNodes: state.expandedNodes,
          loadedParentIds: state.loadedParentIds,
          focusedNodeId: state.focusedNodeId,
          pinnedNodes: state.pinnedNodes
        })
      }
    ),
    {
      name: 'tree'
    }
  )
);
