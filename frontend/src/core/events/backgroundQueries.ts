import api from '@/api';
import type { GridMetaType, RanQueryType, RunQueryResponseType } from '@/api/query/types';
import { markQueryError } from '@/components/base/SqlEditor/helpers/queryErrorMark';
import { indexedDBService } from '@/core/indexedDB/indexedDB.service';
import locales from '@/locales';
import { useBackgroundQueryStore, type BackgroundQuery } from '@/store/backgroundQuery/backgroundQuery.store';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import type { JobEvent } from '@/store/jobEvents/jobEvents.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import type { DataTabType } from '@/types';
import { toast } from 'sonner';

/** What an editor tab keeps next to the rows of a run. */
export function rawQueryMeta(tabId: string, res: RunQueryResponseType, ran?: RanQueryType): GridMetaType {
  const { getQuery } = useTabStore.getState();
  const connectionType = useConnectionStore.getState().currentConnection()?.type;
  return {
    gridEditable: !!res.editable,
    updatableNodeId: res.nodeId,
    editableReason: res.editableReason,
    drivingTable: res.drivingTable,
    queryError: res.error,
    queryErrorMark: markQueryError(getQuery(tabId), res, ran?.at ?? 0, connectionType),
    ranQuery: ran
  };
}

/** Puts a finished query's rows where its tab loads them from, the way a normal run leaves them. */
export async function storeQueryResult(
  tabId: string,
  { kind, ran }: Pick<BackgroundQuery, 'kind' | 'ran'>,
  res: RunQueryResponseType
): Promise<void> {
  const tab = useTabStore
    .getState()
    .getTabs()
    .find((item) => item.id === tabId) as DataTabType | undefined;
  const gridMeta: GridMetaType =
    kind === 'raw'
      ? rawQueryMeta(tabId, res, ran)
      : { gridEditable: !!tab?.editable, updatableNodeId: tab?.nodeId, totalRows: res.total, queryError: res.error };

  // A failed table run keeps the columns the tab already has; see runQuery in dataQuery.slice.
  const columns = !res.error ? res.columns : kind === 'run' ? await indexedDBService.getColumns(tabId) : [];
  await Promise.all([
    indexedDBService.saveRows(tabId, res.error ? [] : res.data),
    indexedDBService.saveColumns(tabId, columns, gridMeta)
  ]);
  if (kind === 'run' && res.query) useTabStore.getState().updateQuery(res.query, tabId);
}

/**
 * Looks at a job's saved state and settles its tab if it already ended. The end can come before the answer that
 * made the tab wait, and after a break in the live stream; the database has it either way.
 */
export async function reconcileBackgroundQuery(jobId: number): Promise<void> {
  try {
    const job = await api.job.detail(String(jobId));
    await settleBackgroundQuery({
      id: job.id,
      type: job.type,
      status: job.status,
      progress: job.progress,
      message: job.message,
      error: job.error
    });
  } catch {
    // Not found or unreachable: the next event or reconnect looks again.
  }
}

/** A job ended: if a tab was waiting on it, hand the tab its rows or say why there are none. */
export async function settleBackgroundQuery(event: JobEvent): Promise<void> {
  if (event.status === 'pending' || event.status === 'running') return;

  const store = useBackgroundQueryStore.getState();
  const waiting = Object.entries(store.byTab).find(([, query]) => query.jobId === event.id);
  if (!waiting) return;

  const [tabId, query] = waiting;
  store.clear(tabId);

  if (event.status === 'failed') {
    toast.error(event.error || locales.query_failed);

    return;
  }

  if (event.status !== 'completed') return;

  try {
    const job = await api.job.detail(String(event.id));
    const res = job.result?.data as RunQueryResponseType | undefined;
    if (!res) return;

    await storeQueryResult(tabId, query, res);
    if (query.kind === 'raw' && !res.error) void useTreeStore.getState().reloadTree(false);
    useBackgroundQueryStore.getState().deliver(tabId);
  } catch {
    toast.error(locales.query_failed);
  }
}
