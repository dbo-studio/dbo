import type { TreeNodeType } from '@/types/Tree';
import type { IconTypes } from '@/components/base/CustomIcon/types';

export type CatalogType = {
  version: number;
  unchanged: boolean;
  complete: boolean;
  /** Templates: `id` is the id prefix, and params hold marks for the name and id. */
  kinds: TreeNodeType[];
  paths: string[][];
  items: (string | number)[][];
};

export type CatalogHit = { node: TreeNodeType; path: string[] };

type Base = {
  /** Stable across sessions; recents are matched by it. */
  key: string;
  label: string;
  hint?: string;
  icon: keyof typeof IconTypes;
  connectionId?: number;
};

export type SearchResult = Base &
  (
    | { type: 'object'; node: TreeNodeType }
    | { type: 'column'; table: string; column: string }
    | { type: 'query'; query: string }
    | { type: 'command'; run: () => void }
  );
