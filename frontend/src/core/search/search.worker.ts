import { buildIndex, type IndexQuery, queryIndex, type SearchIndex } from './matcher';
import type { CatalogHit, CatalogType } from './types';

export type WorkerRequest =
  | { id: number; type: 'load'; key: string; catalog: CatalogType }
  | { id: number; type: 'query'; key: string; query: IndexQuery; limit: number; boosts: Record<string, number> }
  | { id: number; type: 'drop'; key: string };

export type WorkerResponse = { id: number; hits: CatalogHit[]; total: number };

const indexes = new Map<string, { index: SearchIndex; catalog: CatalogType }>();

/** Fills the marks of a kind's template with one object's name and id. */
function toHit(catalog: CatalogType, i: number): CatalogHit {
  const item = catalog.items[i];
  const template = catalog.kinds[item[1] as number];
  const name = item[0] as string;
  const id = (item[3] as string | undefined) ?? `${template.id}${name}`;
  const marks: Record<string, string> = { '\u0000name': name, '\u0000id': id };
  const fill = <T extends { params?: Record<string, unknown> }>(action: T): T =>
    action.params
      ? {
          ...action,
          params: Object.fromEntries(
            Object.entries(action.params).map(([k, v]) => [k, typeof v === 'string' ? (marks[v] ?? v) : v])
          )
        }
      : action;

  return {
    node: {
      ...template,
      id,
      name,
      children: [],
      action: fill(template.action),
      contextMenu: template.contextMenu?.map(fill) ?? []
    },
    path: catalog.paths[item[2] as number]
  };
}

self.onmessage = ({ data }: MessageEvent<WorkerRequest>): void => {
  const reply = (hits: CatalogHit[] = [], total = 0): void =>
    self.postMessage({ id: data.id, hits, total } satisfies WorkerResponse);

  if (data.type === 'load') {
    const { kinds, paths, items } = data.catalog;
    indexes.set(data.key, {
      catalog: data.catalog,
      index: buildIndex({ kinds: kinds.map((kind) => kind.type), ids: kinds.map((kind) => kind.id), paths, items })
    });
    reply();
  } else if (data.type === 'drop') {
    indexes.delete(data.key);
    reply();
  } else {
    const entry = indexes.get(data.key);
    if (!entry) return reply();
    const { hits, total } = queryIndex(entry.index, data.query, data.limit, data.boosts);
    reply(
      hits.map((i) => toHit(entry.catalog, i)),
      total
    );
  }
};
