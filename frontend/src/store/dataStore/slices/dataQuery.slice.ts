import { openBottomPanel } from '@/core/bottomPanel';
import { TabMode } from '@/core/enums';
import { runQueryInBackground, runRawQueryInBackground } from '@/api/query';
import {
  isBackgroundQuery,
  type BackgroundQueryType,
  type GridMetaType,
  type RanQueryType,
  type RunQueryResponseType
} from '@/api/query/types';
import { filterOperatorRequiresValue } from '@/core/constants';
import { rawQueryMeta, reconcileBackgroundQuery } from '@/core/events/backgroundQueries';
import { indexedDBService } from '@/core/indexedDB/indexedDB.service';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';
import { getSafeModeError } from '@/core/utils/safeMode';
import { debouncedSaveToIndexedDB } from '@/core/utils/indexedDbHelper';
import { summarizeQueryResult } from '@/core/utils/queryResultSummary';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useBackgroundQueryStore } from '@/store/backgroundQuery/backgroundQuery.store';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useTransactionStore } from '@/store/transactionStore/transaction.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { getEditorSessionContext } from '@/hooks/useEditorSessionContext';
import { DataTabType, EditorTabType } from '@/types';
import type { StateCreator } from 'zustand';
import { toast } from 'sonner';
import { selectPaneSelectedTab, selectPaneSelectedTabId, useTabStore } from '@/store/tabStore/tab.store';
import type {
  DataColumnSlice,
  DataEditedRowsSlice,
  DataQuerySlice,
  DataRemovedRowsSlice,
  DataRowSlice,
  DataSelectedRowsSlice,
  DataStore,
  DataUnsavedRowsSlice
} from '../types';

const isCanceledError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'CanceledError' || error.name === 'AbortError');

export const createDataQuerySlice: StateCreator<
  DataStore &
    DataQuerySlice &
    DataColumnSlice &
    DataRowSlice &
    DataEditedRowsSlice &
    DataRemovedRowsSlice &
    DataUnsavedRowsSlice &
    DataSelectedRowsSlice,
  [['zustand/devtools', never]],
  [],
  DataQuerySlice
> = (set, get) => {
  let queryAbortController: AbortController | undefined;

  const attachAbortController = (abortController?: AbortController): AbortController => {
    queryAbortController?.abort();
    const controller = abortController ?? new AbortController();
    queryAbortController = controller;
    return controller;
  };

  const clearAbortController = (controller: AbortController): void => {
    if (queryAbortController === controller) {
      queryAbortController = undefined;
    }
  };

  return {
    isDataFetching: false,
    reRunQuery: false,
    reRender: false,
    lastQueryResult: undefined,
    pendingEditorQueryRun: undefined,
    pendingTerminalCommand: undefined,
    gridEditable: false,
    updatableNodeId: undefined,
    editableReason: undefined,
    drivingTable: undefined,
    queryPaginated: false,
    totalRows: undefined,
    queryError: undefined,
    queryErrorMark: undefined,
    ranQuery: undefined,
    clearPendingTerminalCommand: (): void => {
      set({ pendingTerminalCommand: undefined }, undefined, 'clearPendingTerminalCommand');
    },
    sendToTerminal: (command: string, run: boolean): void => {
      set({ pendingTerminalCommand: { command, run } }, undefined, 'sendToTerminal');
      openBottomPanel('terminal');
    },
    clearPendingEditorQueryRun: (): void => {
      set({ pendingEditorQueryRun: undefined }, undefined, 'clearPendingEditorQueryRun');
    },
    cancelRunningQuery: (options?: { silent?: boolean }): void => {
      if (!queryAbortController) {
        return;
      }
      queryAbortController.abort();
      queryAbortController = undefined;
      set({ isDataFetching: false }, undefined, 'cancelRunningQuery');
      if (!options?.silent) {
        toast.info(locales.query_cancelled);
      }
    },
    runQueryInEditor: (query: string): void => {
      const tab = useTabStore.getState().addEditorTab(query);
      set({ pendingEditorQueryRun: { tabId: tab.id, query, run: true } }, undefined, 'runQueryInEditor');
    },
    insertQueryInEditor: (query: string): void => {
      const tabStore = useTabStore.getState();
      const selected = tabStore.selectedTab();
      const tab = selected?.mode === TabMode.Query ? selected : tabStore.addEditorTab(query);
      set({ pendingEditorQueryRun: { tabId: tab.id, query, run: false } }, undefined, 'insertQueryInEditor');
    },
    toggleReRunQuery(): void {
      set({ reRunQuery: !get().reRunQuery }, undefined, 'toggleReRunQuery');
    },
    toggleReRender(): void {
      set({ reRender: !get().reRender }, undefined, 'toggleReRender');
    },
    toggleDataFetching: (loading?: boolean): void => {
      set({ isDataFetching: loading ?? !get().isDataFetching }, undefined, 'toggleDataFetching');
    },
    updateGridMeta: async (meta: GridMetaType): Promise<void> => {
      const selectedTabId = selectPaneSelectedTabId(get().paneId);
      set(
        {
          gridEditable: meta.gridEditable,
          updatableNodeId: meta.updatableNodeId,
          editableReason: meta.editableReason,
          drivingTable: meta.drivingTable,
          totalRows: meta.totalRows,
          queryError: meta.queryError,
          queryErrorMark: meta.queryErrorMark,
          ranQuery: meta.ranQuery
        },
        undefined,
        'updateGridMeta'
      );

      if (selectedTabId) {
        await indexedDBService.saveGridMeta(selectedTabId, meta);
      }
    },
    clearGridChanges: async (): Promise<void> => {
      await Promise.all([get().updateEditedRows([]), get().updateRemovedRows([]), get().updateUnsavedRows([])]);
      get().updateSelectedRows([], true);
    },
    runQuery: async (abortController?: AbortController): Promise<RunQueryResponseType | undefined> => {
      const tab = selectPaneSelectedTab<DataTabType>(get().paneId);
      if (!tab) return;

      const filters = tab.filters ?? [];
      const sorts = tab.sorts ?? [];
      const controller = attachAbortController(abortController);

      const execute = async (confirmed: boolean): Promise<RunQueryResponseType | BackgroundQueryType> => {
        return runQueryInBackground(
          {
            connectionId: Number(tab.connectionId),
            nodeId: tab.nodeId,
            limit: tab.pagination?.limit ?? 100,
            page: tab.pagination?.page ?? 1,
            columns: tab.columns ?? [],
            inlineQuery: tab.inlineQuery,
            filters: filters.filter(
              (f) =>
                f.column.length > 0 &&
                f.operator.length > 0 &&
                f.next.length > 0 &&
                f.isActive &&
                (filterOperatorRequiresValue(f.operator) ? f.value.toString().length > 0 : true)
            ),
            sorts: sorts.filter((f) => f.column.length > 0 && f.operator.length > 0 && f.isActive),
            confirmed,
            backgroundAfterSeconds: useSettingStore.getState().general.backgroundAfterSeconds
          },
          controller.signal
        );
      };

      try {
        get().toggleDataFetching(true);
        await get().clearGridChanges();
        await get().updateGridMeta({
          gridEditable: tab.editable,
          updatableNodeId: tab.nodeId,
          // This tab's own last count (a tab switch clears it): keeps it on screen while the new one loads.
          totalRows: get().totalRows
        });

        const answer = await withSafeModeRetry((confirmed) => execute(!!confirmed));
        if (answer === undefined) {
          return;
        }

        if (controller.signal.aborted) {
          return;
        }

        if (isBackgroundQuery(answer)) {
          useBackgroundQueryStore.getState().start(tab.id, { jobId: answer.jobId, kind: 'run', startedAt: Date.now() });
          void reconcileBackgroundQuery(answer.jobId);

          return;
        }

        const res = answer;
        useTabStore.getState().updateQuery(res.query, tab.id);

        await get().updateGridMeta({
          gridEditable: tab.editable,
          updatableNodeId: tab.nodeId,
          totalRows: res.total,
          queryError: res.error
        });

        // A failed run keeps the table's columns, so the filter that broke it can still be fixed.
        const rows = res.error ? [] : res.data;
        const columns = res.error ? (get().columns ?? []) : res.columns;
        await Promise.all([
          get().updateRows(rows),
          get().updateColumns(columns),
          // updateRows/updateColumns already persist for the selected tab; only a switched tab needs this.
          selectPaneSelectedTabId(get().paneId) === tab.id
            ? Promise.resolve()
            : debouncedSaveToIndexedDB(tab.id, rows, columns)
        ]);

        const summary = summarizeQueryResult(res);
        set(
          {
            lastQueryResult: summary,
            queryPaginated: false
          },
          undefined,
          'runQuerySuccess'
        );
        useAiStore.getState().updateContext({
          ...useAiStore.getState().context,
          queryResultSummary: summary
        });

        return res;
      } catch (error) {
        if (isCanceledError(error) || controller.signal.aborted) {
          return;
        }
        if (!getSafeModeError(error)) {
          toast.error(locales.query_failed);
        }
      } finally {
        clearAbortController(controller);
        get().toggleDataFetching(false);
      }
    },
    runRawQuery: async (
      run?: RanQueryType,
      abortController?: AbortController
    ): Promise<RunQueryResponseType | undefined> => {
      const selectedTabId = selectPaneSelectedTabId(get().paneId);
      const selectedTab = selectPaneSelectedTab<EditorTabType>(get().paneId);
      const currentConnectionId = useConnectionStore.getState().currentConnectionId;
      if (!currentConnectionId || !selectedTabId) return;

      const ran = run ?? get().ranQuery ?? { query: useTabStore.getState().getQuery(selectedTabId), at: 0 };
      const controller = attachAbortController(abortController);

      const execute = async (confirmed: boolean): Promise<RunQueryResponseType | BackgroundQueryType> => {
        const session = getEditorSessionContext();
        return runRawQueryInBackground(
          {
            connectionId: Number(currentConnectionId),
            query: ran.query,
            database: session.database,
            schema: session.schema,
            confirmed,
            limit: selectedTab?.pagination?.limit ?? 100,
            page: selectedTab?.pagination?.page ?? 1,
            backgroundAfterSeconds: useSettingStore.getState().general.backgroundAfterSeconds,
            transactionTab: useTransactionStore.getState().byTab[selectedTabId] ? selectedTabId : undefined
          },
          controller.signal
        );
      };

      try {
        get().toggleDataFetching(true);
        await get().clearGridChanges();

        const answer = await withSafeModeRetry((confirmed) => execute(!!confirmed));
        if (answer === undefined) {
          return;
        }

        if (controller.signal.aborted) {
          return;
        }

        if (isBackgroundQuery(answer)) {
          useBackgroundQueryStore
            .getState()
            .start(selectedTabId, { jobId: answer.jobId, kind: 'raw', startedAt: Date.now(), ran });
          void reconcileBackgroundQuery(answer.jobId);

          return;
        }

        const res = answer;
        const gridMeta = rawQueryMeta(selectedTabId, res, ran);

        await get().updateGridMeta(gridMeta);

        const rows = res.error ? [] : res.data;
        const columns = res.error ? [] : res.columns;
        await Promise.all([
          get().updateRows(rows),
          get().updateColumns(columns),
          indexedDBService.saveRows(selectedTabId, rows),
          indexedDBService.saveColumns(selectedTabId, columns, gridMeta)
        ]);

        const summary = summarizeQueryResult(res);
        set(
          {
            lastQueryResult: summary,
            queryPaginated: !!res.paginated
          },
          undefined,
          'runRawQuerySuccess'
        );
        useAiStore.getState().updateContext({
          ...useAiStore.getState().context,
          queryResultSummary: summary
        });

        if (selectedTab) {
          useSettingStore.getState().setEditorContextForConnection(currentConnectionId, {
            database: selectedTab.database ?? '',
            schema: selectedTab.schema ?? ''
          });
        }

        if (!res.error && !useTransactionStore.getState().byTab[selectedTabId] && schemaChangingSql(ran.query)) {
          void useTreeStore.getState().reloadTree(false);
        }

        return res;
      } catch (error) {
        if (isCanceledError(error) || controller.signal.aborted) {
          return;
        }
        // 409: the server rolled the tab's transaction back (idle timeout) or lost it.
        if ((error as { response?: { status?: number } }).response?.status === 409) {
          useTransactionStore.getState().clear(selectedTabId);
        }
        if (!getSafeModeError(error)) {
          toast.error(locales.query_failed);
        }
      } finally {
        clearAbortController(controller);
        get().toggleDataFetching(false);
      }
    }
  };
};

export const schemaChangingSql = (sql: string): boolean => /\b(?:create|alter|drop|truncate|rename)\b/i.test(sql);
