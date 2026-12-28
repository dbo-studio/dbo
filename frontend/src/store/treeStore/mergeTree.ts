import type { TreeNodeType } from '@/types/Tree';

const indexById = (
  node: TreeNodeType | undefined,
  into = new Map<string, TreeNodeType>()
): Map<string, TreeNodeType> => {
  if (!node) return into;
  into.set(node.id, node);
  node.children?.forEach((child) => indexById(child, into));
  return into;
};

export const treeIds = (tree: TreeNodeType): ReadonlySet<string> => new Set(indexById(tree).keys());

/** Puts freshly read levels under a freshly read root. A folder that was not read again keeps the children it had. */
export function mergeTree(
  root: TreeNodeType,
  previous: TreeNodeType | undefined,
  levels: ReadonlyMap<string, TreeNodeType[]>
): TreeNodeType {
  const known = indexById(previous);

  const merge = (node: TreeNodeType): TreeNodeType => {
    const own = node.children ?? [];
    const read = levels.get(node.id) ?? (own.length > 0 ? own : undefined);
    const children = read ?? (node.hasChildren && node !== root ? known.get(node.id)?.children : undefined) ?? own;
    return { ...node, children: children.map(merge) };
  };

  return merge(root);
}

/** Pins are copies of tree nodes; this brings the ones among the read nodes up to date. */
export function refreshPins(
  pinned: Record<string, TreeNodeType[]>,
  connectionId: number,
  nodes: TreeNodeType[]
): Record<string, TreeNodeType[]> {
  const pins = pinned[connectionId];
  if (!pins?.length) return pinned;

  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (!pins.some((pin) => byId.has(pin.id))) return pinned;

  return {
    ...pinned,
    [connectionId]: pins.map((pin) => {
      const node = byId.get(pin.id);
      return node ? { ...node, children: [] } : pin;
    })
  };
}
