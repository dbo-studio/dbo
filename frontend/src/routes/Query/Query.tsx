import api from '@/api';
import type { RanQueryType, RunQueryResponseType } from '@/api/query/types';
import EmptyState from '@/components/base/EmptyState/EmptyState';
import ResizableYBox from '@/components/base/ResizableBox/ResizableYBox.tsx';
import SqlEditor from '@/components/base/SqlEditor/SqlEditor.tsx';
import { findQueryError } from '@/components/base/SqlEditor/helpers/queryErrorMark';
import { SqlEditorRef } from '@/components/base/SqlEditor/types';
import QueryPlanPanel from '@/components/common/QueryPlan/QueryPlanPanel';
import { useQueryPlan } from '@/components/common/QueryPlan/hooks/useQueryPlan';
import { shortcuts } from '@/core/utils';
import { useCurrentConnection, useLayoutMode, useShortcut } from '@/hooks';
import { useAiBridge } from '@/hooks/useAiBridge';
import { useEditorSessionContext } from '@/hooks/useEditorSessionContext';
import { useSelectedTab } from '@/hooks/useSelectedTab';
import { useSyncEditorContext } from '@/hooks/useSyncEditorContext';
import locales from '@/locales';
import BackgroundQueryNotice from '@/components/common/BackgroundQueryNotice/BackgroundQueryNotice';
import { useBackgroundQueryStore } from '@/store/backgroundQuery/backgroundQuery.store';
import { schemaChangingSql } from '@/store/dataStore/slices/dataQuery.slice';
import { useDataStore, useDataStoreApi } from '@/store/dataStore/data.store';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { selectTabs, useTabStore } from '@/store/tabStore/tab.store';
import { useTransactionStore } from '@/store/transactionStore/transaction.store';
import type { AutoCompleteType, ColumnType, EditorTabType, RowType } from '@/types';
import { Tab, Tabs } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as monaco from 'monaco-editor';
import type { JSX, SyntheticEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { QueryContainerStyled, QueryEditorBoxStyled } from './Query.styled';
import QueryEditorActionBar from './QueryEditorActionBar/QueryEditorActionBar';
import QueryResultGrid from './QueryResultGrid/QueryResultGrid';
import SqlKeyBar from './SqlKeyBar/SqlKeyBar';

type QueryMobileView = 'editor' | 'results';

const EMPTY_ROWS: RowType[] = [];
const EMPTY_COLUMNS: ColumnType[] = [];

const EMPTY_CATALOG: AutoCompleteType = { databases: [], schemas: [], tables: [], columns: {}, views: [] };

const tabModelPath = (tabId: string): string => `query-tab/${tabId}`;

const getActiveColumns = (columns: ColumnType[] | undefined): ColumnType[] =>
  columns?.filter((column) => column.isActive !== false) ?? [];

export default function Query(): JSX.Element {
  const selectedTab = useSelectedTab<EditorTabType>();
  const currentConnection = useCurrentConnection();
  const { database: sessionDatabase, schema: sessionSchema } = useEditorSessionContext();
  const { isMobile } = useLayoutMode();
  const sqlEditorRef = useRef<SqlEditorRef>(null);

  const getQuery = useTabStore((state) => state.getQuery);
  const updateQuery = useTabStore((state) => state.updateQuery);
  const dataStoreApi = useDataStoreApi();
  const runRawQuery = useDataStore((state) => state.runRawQuery);
  const loadDataFromIndexedDB = useDataStore((state) => state.loadDataFromIndexedDB);
  const pendingEditorQueryRun = useDataStore((state) => state.pendingEditorQueryRun);
  const clearPendingEditorQueryRun = useDataStore((state) => state.clearPendingEditorQueryRun);
  const rows = useDataStore((state) => state.rows ?? EMPTY_ROWS);
  const allColumns = useDataStore((state) => state.columns ?? EMPTY_COLUMNS);

  const [value, setValue] = useState(() => getQuery(selectedTab?.id));
  const [mobileView, setMobileView] = useState<QueryMobileView>('editor');
  const [prevTabId, setPrevTabId] = useState(selectedTab?.id);

  if (selectedTab?.id !== prevTabId) {
    setPrevTabId(selectedTab?.id);
    setValue(getQuery(selectedTab?.id));
    setMobileView('editor');
  }

  const isDataFetching = useDataStore((state) => state.isDataFetching);
  const cancelRunningQuery = useDataStore((state) => state.cancelRunningQuery);
  const { askAboutSelection } = useAiBridge();
  const connectionId = currentConnection?.id;
  const queryClient = useQueryClient();

  // The server may still hold this tab's transaction after a reload, or have rolled it back on idle.
  useEffect(() => {
    if (!selectedTab?.id || connectionId === undefined) return;
    const tab = selectedTab.id;
    void api.query
      .transactionActive({ connectionId, tab })
      .then((active) => {
        if (active) useTransactionStore.getState().set(tab, connectionId);
        else useTransactionStore.getState().clear(tab);
      })
      .catch(() => undefined);
  }, [selectedTab?.id, connectionId]);

  const {
    data: autocomplete,
    isPlaceholderData,
    isFetching: isCatalogLoading,
    isError: isCatalogFailed,
    refetch: refetchCatalog
  } = useQuery({
    queryKey: ['autocomplete', currentConnection?.id, sessionDatabase, sessionSchema],
    queryFn: async (): Promise<AutoCompleteType> =>
      api.query.autoComplete({
        connectionId: currentConnection?.id ?? 0,
        database: sessionDatabase,
        schema: sessionSchema
      }),
    enabled: !!currentConnection,
    // Picking a schema loads a new catalog; until then the editor keeps what still holds.
    placeholderData: (previous, previousQuery): AutoCompleteType | undefined => {
      const [, connection, database, schema] = previousQuery?.queryKey ?? [];
      if (!previous || connection !== connectionId) return undefined;
      const sameDatabase = !database || database === sessionDatabase;
      if (sameDatabase && (!schema || schema === sessionSchema)) return previous;
      return { ...EMPTY_CATALOG, databases: previous.databases, schemas: sameDatabase ? previous.schemas : [] };
    }
  });

  useSyncEditorContext(
    autocomplete && !isPlaceholderData
      ? { databases: autocomplete.databases ?? [], schemas: autocomplete.schemas ?? [] }
      : undefined
  );

  // Closed tabs leave their editor text behind; the open ones keep it for undo.
  const tabs = useTabStore(selectTabs);
  useEffect(() => {
    const open = new Set(tabs.map((tab) => `/${tabModelPath(tab.id)}`));
    monaco.editor
      .getModels()
      .filter(({ uri }) => uri.path.startsWith(`/${tabModelPath('')}`) && !open.has(uri.path))
      .forEach((model) => model.dispose());
  }, [tabs]);

  const loadData = useCallback(async (): Promise<void> => {
    try {
      await loadDataFromIndexedDB();
    } catch {
      /* ignored */
    }
  }, [loadDataFromIndexedDB]);

  useEffect(() => {
    if (!selectedTab?.id) {
      return;
    }

    const pending = dataStoreApi.getState().pendingEditorQueryRun;
    if (pending?.tabId === selectedTab.id) {
      return;
    }

    void loadData().catch(() => undefined);
  }, [selectedTab?.id, loadData, dataStoreApi]);

  // A query that ran in the background hands its rows over here when it ends.
  const waitingOnBackground = useBackgroundQueryStore((state) => (selectedTab ? !!state.byTab[selectedTab.id] : false));
  const delivered = useBackgroundQueryStore((state) => (selectedTab ? (state.delivered[selectedTab.id] ?? 0) : 0));
  useEffect(() => {
    if (delivered > 0) void loadData();
  }, [delivered, loadData]);

  const applyQueryResult = useCallback(
    (res: RunQueryResponseType | undefined): void => {
      const columns = getActiveColumns(res?.columns);
      if ((columns.length > 0 || res?.error) && isMobile) {
        setMobileView('results');
      }
    },
    [isMobile]
  );

  const executeRawQuery = useCallback(
    async (run: RanQueryType): Promise<RunQueryResponseType | undefined> => {
      if (selectedTab) {
        const latestTab = useTabStore.getState().selectedTab<EditorTabType>();
        const pagination = latestTab?.pagination ?? { page: 1, limit: 100 };
        if (latestTab && pagination.page !== 1) {
          useTabStore.getState().updateSelectedTab({
            ...latestTab,
            pagination: { ...pagination, page: 1 }
          });
        }
      }
      const res = await runRawQuery(run);
      applyQueryResult(res);
      if (res && !res.error) {
        // Tables already described in the editor may have changed too.
        if (schemaChangingSql(run.query))
          void queryClient.invalidateQueries({ queryKey: ['autocomplete', connectionId] });
        else void refetchCatalog();
      }
      return res;
    },
    [applyQueryResult, connectionId, queryClient, refetchCatalog, runRawQuery, selectedTab]
  );

  useEffect(() => {
    if (!pendingEditorQueryRun || pendingEditorQueryRun.tabId !== selectedTab?.id) {
      return;
    }

    const { query, run } = pendingEditorQueryRun;
    clearPendingEditorQueryRun();

    const runPending = async (): Promise<void> => {
      setValue(query);
      updateQuery(query, selectedTab?.id);
      if (!run) return;
      const res = await executeRawQuery({ query, at: 0 });
      if (res && !res.error) {
        toast.success(locales.run_query);
      }
    };

    void runPending();
  }, [pendingEditorQueryRun, selectedTab?.id, clearPendingEditorQueryRun, executeRawQuery, updateQuery]);

  const handleUpdateState = (query: string): void => {
    setValue(query);
    updateQuery(query, selectedTab?.id);
  };

  const queryPlan = useQueryPlan(selectedTab?.id ?? '');
  const explainQuery = async (): Promise<void> => {
    const query = sqlEditorRef.current?.getStatement() ?? value;
    if (connectionId === undefined || !query.trim()) return;
    if (isMobile) setMobileView('results');
    await queryPlan.explain({
      connectionId,
      query,
      database: sessionDatabase || undefined,
      schema: sessionSchema || undefined
    });
  };

  const runQuery = async (): Promise<void> => {
    if (queryPlan.state) queryPlan.close();
    await executeRawQuery(sqlEditorRef.current?.getQueryToRun() ?? { query: value, at: 0 });
  };

  useShortcut(shortcuts.runQuery, () => {
    if (!isDataFetching) {
      void runQuery();
    }
  });
  useShortcut(shortcuts.cancelQuery, () => {
    if (isDataFetching) {
      cancelRunningQuery();
    }
  });

  const handleAiExplain = (): void => {
    const sql = sqlEditorRef.current?.getSelectedQuery()?.trim();
    if (!sql) {
      return;
    }
    askAboutSelection(sql, 'explain');
  };

  const handleMobileViewChange = (_: SyntheticEvent, nextView: QueryMobileView): void => {
    setMobileView(nextView);
  };

  const displayRows = rows;
  const displayColumns = useMemo(() => getActiveColumns(allColumns), [allColumns]);

  const hasResults = useDataStore((state) => !!state.queryError) || displayColumns.length > 0 || !!queryPlan.state;
  const showMobileTabs = isMobile && hasResults;
  // Initial results panel size; container is flex-sized so this must leave room for the editor.
  const resultsPanelHeight = queryPlan.state ? 440 : 320;

  const liveCheckOn = useSettingStore((state) => state.editor.liveCheck);
  const inTransaction = useTransactionStore((state) => !!selectedTab && selectedTab.id in state.byTab);
  const liveCheck =
    (liveCheckOn === 'all' || (liveCheckOn === 'notProduction' && currentConnection?.env !== 'prod')) &&
    !['alert', 'safe'].includes(currentConnection?.safeMode ?? '') &&
    // Only the transaction itself sees what it changed.
    !inTransaction;

  const errorMark = useDataStore((state) => state.queryErrorMark);
  const errorRange = errorMark && findQueryError(value, errorMark, currentConnection?.type);
  const errorProps = errorRange && {
    errorLine: value.slice(0, errorRange.start).split('\n').length,
    onLocateError: (): void => {
      setMobileView('editor');
      sqlEditorRef.current?.reveal(errorRange);
    }
  };

  const results = queryPlan.state ? (
    <QueryPlanPanel
      state={queryPlan.state}
      onAnalyze={(): void => void queryPlan.analyze()}
      onClose={queryPlan.close}
      onLeave={(): void => setMobileView('editor')}
    />
  ) : (
    <QueryResultGrid loading={isDataFetching} rows={displayRows} columns={displayColumns} {...errorProps} />
  );

  return (
    <>
      <QueryEditorActionBar
        loading={isDataFetching}
        onRunQuery={() => void runQuery()}
        onAiExplain={handleAiExplain}
        onExplain={(): void => void explainQuery()}
        databases={autocomplete?.databases ?? []}
        schemas={autocomplete?.schemas ?? []}
        catalogLoading={isCatalogLoading}
        onRetryCatalog={isCatalogFailed ? () => void refetchCatalog() : undefined}
        onFormat={(): void => setValue(getQuery())}
      />
      {showMobileTabs && (
        <Tabs className='MuiTabs-flat' value={mobileView} onChange={handleMobileViewChange} variant='fullWidth'>
          <Tab className='Mui-flat' value='editor' label={locales.query_editor} />
          <Tab className='Mui-flat' value='results' label={locales.query_results} />
        </Tabs>
      )}
      <QueryContainerStyled>
        {(!isMobile || mobileView === 'editor') && (
          <QueryEditorBoxStyled>
            <SqlEditor
              ref={sqlEditorRef}
              onRunQuery={() => void runQuery()}
              onChange={handleUpdateState}
              onExplain={(): void => void explainQuery()}
              onAiSelection={(sql, action) => askAboutSelection(sql, action)}
              path={selectedTab ? tabModelPath(selectedTab.id) : undefined}
              context={{
                connectionId,
                connectionType: currentConnection?.type,
                database: sessionDatabase,
                schema: sessionSchema,
                loading: isCatalogLoading
              }}
              autocomplete={autocomplete ?? EMPTY_CATALOG}
              value={value}
              liveCheck={liveCheck}
              problem={errorRange && { ...errorRange, message: errorMark.message }}
            />
          </QueryEditorBoxStyled>
        )}
        {isMobile && mobileView === 'editor' && <SqlKeyBar editorRef={sqlEditorRef} />}

        {waitingOnBackground && selectedTab ? (
          <BackgroundQueryNotice tabId={selectedTab.id} />
        ) : hasResults ? (
          isMobile ? (
            mobileView === 'results' && results
          ) : (
            <ResizableYBox height={resultsPanelHeight} direction={'btt'}>
              {results}
            </ResizableYBox>
          )
        ) : (
          !isMobile && (
            <EmptyState
              icon='sql'
              title={locales.query_empty_results_title}
              description={locales.query_empty_results_description}
            />
          )
        )}
      </QueryContainerStyled>
    </>
  );
}
