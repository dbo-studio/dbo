import api from '@/api';
import type { RunQueryResponseType } from '@/api/query/types';
import EmptyState from '@/components/base/EmptyState/EmptyState';
import ResizableYBox from '@/components/base/ResizableBox/ResizableYBox.tsx';
import SqlEditor from '@/components/base/SqlEditor/SqlEditor.tsx';
import { SqlEditorRef } from '@/components/base/SqlEditor/types';
import { shortcuts } from '@/core/utils';
import { useCurrentConnection, useLayoutMode, useShortcut } from '@/hooks';
import { useAiBridge } from '@/hooks/useAiBridge';
import { useEditorSessionContext } from '@/hooks/useEditorSessionContext';
import { useSelectedTab } from '@/hooks/useSelectedTab';
import { useSyncEditorContext } from '@/hooks/useSyncEditorContext';
import locales from '@/locales';
import SqlFileNotice from '@/components/common/SqlFileNotice/SqlFileNotice';
import { exportSqlFile, isLargeSql, sqlTab } from '@/store/tabStore/sqlDocuments';
import BackgroundQueryNotice from '@/components/common/BackgroundQueryNotice/BackgroundQueryNotice';
import { useBackgroundQueryStore } from '@/store/backgroundQuery/backgroundQuery.store';
import { useDataStore, useDataStoreApi } from '@/store/dataStore/data.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useTransactionStore } from '@/store/transactionStore/transaction.store';
import type { AutoCompleteType, ColumnType, EditorTabType, RowType } from '@/types';
import { Tab, Tabs } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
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
  // A disk reload can replace the document without changing tabs.
  const documentKey = String(selectedTab?.id) + ':' + (selectedTab?.textRevision ?? 0);
  const [previousDocument, setPreviousDocument] = useState(documentKey);
  if (previousDocument !== documentKey) {
    setPreviousDocument(documentKey);
    setValue(getQuery(selectedTab?.id));
    setMobileView('editor');
  }

  const isDataFetching = useDataStore((state) => state.isDataFetching);
  const cancelRunningQuery = useDataStore((state) => state.cancelRunningQuery);
  const { askAboutSelection } = useAiBridge();
  const connectionId = currentConnection?.id;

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

  const { data: autocomplete } = useQuery({
    queryKey: ['autocomplete', currentConnection?.id, sessionDatabase, sessionSchema],
    queryFn: async (): Promise<AutoCompleteType> =>
      api.query.autoComplete({
        connectionId: currentConnection?.id ?? 0,
        database: sessionDatabase,
        schema: sessionSchema
      }),
    enabled: !!currentConnection
  });

  useSyncEditorContext(
    autocomplete ? { databases: autocomplete.databases ?? [], schemas: autocomplete.schemas ?? [] } : undefined
  );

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
      if (columns.length > 0 && isMobile) {
        setMobileView('results');
      }
    },
    [isMobile]
  );

  const executeRawQuery = useCallback(
    async (sql?: string): Promise<RunQueryResponseType | undefined> => {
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
      const res = await runRawQuery(sql);
      applyQueryResult(res);
      return res;
    },
    [applyQueryResult, runRawQuery, selectedTab]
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
      const res = await executeRawQuery(query);
      if (res) {
        toast.success(locales.run_query);
      }
    };

    void runPending();
  }, [pendingEditorQueryRun, selectedTab?.id, clearPendingEditorQueryRun, executeRawQuery, updateQuery]);

  const handleUpdateState = (query: string): void => {
    setValue(query);
    updateQuery(query, selectedTab?.id);
  };

  const runQuery = async (): Promise<void> => {
    const selectedQuery = sqlEditorRef.current?.getSelectedQuery();
    await executeRawQuery(selectedQuery === '' ? undefined : selectedQuery);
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

  const saveSelection = (sql: string): void => {
    const file = sqlTab()?.file;
    void exportSqlFile(locales.sql_file_selection_name, sql, { encoding: 'utf-8', eol: file?.eol ?? 'LF' });
  };

  const displayRows = rows;
  const displayColumns = useMemo(() => getActiveColumns(allColumns), [allColumns]);

  const hasResults = displayColumns.length > 0;
  const showMobileTabs = isMobile && hasResults;
  // Initial results panel size; container is flex-sized so this must leave room for the editor.
  const resultsPanelHeight = 320;

  return (
    <>
      <QueryEditorActionBar
        loading={isDataFetching}
        onRunQuery={() => void runQuery()}
        onAiExplain={handleAiExplain}
        databases={autocomplete?.databases ?? []}
        schemas={autocomplete?.schemas ?? []}
        onFormat={(): void => setValue(getQuery(selectedTab?.id))}
      />
      {selectedTab && <SqlFileNotice key={selectedTab.id} tab={selectedTab} text={value} />}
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
              onRunStatement={(sql) => void executeRawQuery(sql)}
              onSaveSelection={saveSelection}
              readOnly={selectedTab?.file?.encoding === 'other'}
              light={isLargeSql(value)}
              onAiSelection={(sql, action) => askAboutSelection(sql, action)}
              autocomplete={
                autocomplete ?? {
                  databases: [],
                  schemas: [],
                  tables: [],
                  columns: {},
                  views: []
                }
              }
              value={value}
            />
          </QueryEditorBoxStyled>
        )}
        {isMobile && mobileView === 'editor' && <SqlKeyBar editorRef={sqlEditorRef} />}

        {waitingOnBackground && selectedTab ? (
          <BackgroundQueryNotice tabId={selectedTab.id} />
        ) : hasResults ? (
          isMobile ? (
            mobileView === 'results' && (
              <QueryResultGrid
                loading={isDataFetching}
                rows={displayRows}
                columns={displayColumns}
                source={selectedTab?.resultSource}
              />
            )
          ) : (
            <ResizableYBox height={resultsPanelHeight} direction={'btt'}>
              <QueryResultGrid
                loading={isDataFetching}
                rows={displayRows}
                columns={displayColumns}
                source={selectedTab?.resultSource}
              />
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
