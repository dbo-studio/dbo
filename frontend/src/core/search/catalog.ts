import { api } from '@/core/api';
import { useAuthStore } from '@/store/authStore/auth.store';
import { useSearchStore } from '@/store/searchStore/search.store';
import { openDB } from 'idb';
import type { IndexQuery } from './matcher';
import type { WorkerRequest, WorkerResponse } from './search.worker';
import type { CatalogType } from './types';

/** Object names only, per user and connection, so reopening answers at once. */
const db = () => openDB('dbo-search', 1, { upgrade: (d) => void d.createObjectStore('catalogs') });

const keyOf = (connectionId: number): string => `${useAuthStore.getState().user?.id ?? 'local'}/${connectionId}`;

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, (response: WorkerResponse) => void>();
const loaded = new Map<string, CatalogType>();

type Message = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

function send(message: Message): Promise<WorkerResponse> {
  if (!worker) {
    worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>): void => {
      waiting.get(data.id)?.(data);
      waiting.delete(data.id);
    };
  }
  const id = ++nextId;

  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker?.postMessage({ ...message, id });
  });
}

async function load(key: string, catalog: CatalogType): Promise<void> {
  loaded.set(key, catalog);
  await send({ type: 'load', key, catalog });
}

/** Brings the local index up to the server's version. */
export async function syncCatalog(connectionId: number): Promise<{ version: number; complete: boolean }> {
  const key = keyOf(connectionId);
  let current = loaded.get(key);
  if (!current) {
    current = await db()
      .then((d) => d.get('catalogs', key) as Promise<CatalogType | undefined>)
      .catch(() => undefined);
    if (current) await load(key, current);
  }

  const fresh = (
    await api.get<{ data: CatalogType }>(`/connections/${connectionId}/catalog`, {
      params: { version: current?.version }
    })
  ).data.data;

  // Only these two leave: react-query would otherwise compare every name on each poll.
  if (fresh.unchanged && current) return { version: current.version, complete: current.complete };

  await load(key, fresh);
  // A browser without storage still searches; it only reads the names again next time.
  await db()
    .then((d) => d.put('catalogs', fresh, key))
    .catch(() => undefined);

  return { version: fresh.version, complete: fresh.complete };
}

export async function searchCatalog(
  connectionId: number,
  query: IndexQuery,
  limit: number,
  boosts: Record<string, number> = {}
): Promise<WorkerResponse> {
  return send({ type: 'query', key: keyOf(connectionId), query, limit, boosts });
}

/** Drops the stored names of one connection, or of all of them (sign out). */
export async function forgetCatalog(connectionId?: number): Promise<void> {
  useSearchStore.getState().forget(connectionId);
  const keys = connectionId === undefined ? [...loaded.keys()] : [keyOf(connectionId)];
  for (const key of keys) {
    if (loaded.delete(key)) await send({ type: 'drop', key });
  }
  await db()
    .then((d) => (connectionId === undefined ? d.clear('catalogs') : d.delete('catalogs', keyOf(connectionId))))
    .catch(() => undefined);
}
