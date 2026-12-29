import type { TreeNodeType } from '@/types/Tree';

export type FlatNodeRow = {
  kind: 'node';
  key: string;
  node: TreeNodeType;
  level: number;
  posInSet: number;
  setSize: number;
  parentId: string | null;
  isExpanded: boolean;
};

/** Placeholder under an open folder: shimmer while a slow load runs, or an "Empty" note once it came back with nothing. */
export type FlatLoadingRow = { kind: 'loading'; key: string; level: number; empty?: boolean };

export type FlatRow = FlatNodeRow | FlatLoadingRow;

/**
 * Turns the lazily loaded tree into the visible list of rows. Only expanded, already-loaded folders
 * contribute rows; collapsed or unloaded folders are a single row, so nothing here triggers loading.
 */
export function flattenTree(
  root: TreeNodeType | null,
  expandedIds: ReadonlySet<string>,
  loadingIds: ReadonlySet<string>,
  searchTerm: string,
  collapsedDuringSearch: ReadonlySet<string> = new Set(),
  emptyIds: ReadonlySet<string> = new Set(),
  hitIds: ReadonlySet<string> = new Set()
): FlatRow[] {
  const term = searchTerm.trim().toLowerCase();
  const rows: FlatRow[] = [];

  // The search service also finds names that do not contain the term as typed, such as "ord_cre" for orders_created.
  const matchesName = (node: TreeNodeType): boolean => node.name.toLowerCase().includes(term) || hitIds.has(node.id);
  /** True when the node or any already-loaded descendant matches the search term. */
  const matchesSearch = (node: TreeNodeType): boolean => matchesName(node) || (node.children ?? []).some(matchesSearch);

  const visit = (
    node: TreeNodeType,
    level: number,
    posInSet: number,
    setSize: number,
    parentId: string | null
  ): void => {
    const children = node.children ?? [];
    // A name match keeps every child (so "Tables" stays browsable); otherwise only the matching path.
    const visibleChildren = term && !matchesName(node) ? children.filter((c) => matchesSearch(c)) : children;
    const searchReveals = Boolean(term) && visibleChildren.length > 0 && children.some((c) => matchesSearch(c));
    const isExpanded = expandedIds.has(node.id) || (searchReveals && !collapsedDuringSearch.has(node.id));

    rows.push({ kind: 'node', key: node.id, node, level, posInSet, setSize, parentId, isExpanded });

    if (!isExpanded) return;

    if (visibleChildren.length === 0 && loadingIds.has(node.id)) {
      rows.push({ kind: 'loading', key: `${node.id}:loading`, level: level + 1 });
      return;
    }

    if (visibleChildren.length === 0 && !term && emptyIds.has(node.id)) {
      rows.push({ kind: 'loading', key: `${node.id}:empty`, level: level + 1, empty: true });
      return;
    }

    visibleChildren.forEach((child, index) => visit(child, level + 1, index + 1, visibleChildren.length, node.id));
  };

  if (root && (!term || matchesSearch(root))) {
    visit(root, 0, 1, 1, null);
  }

  return rows;
}
