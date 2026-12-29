import api from '@/api';
import ResizableXBox from '@/components/base/ResizableBox/ResizableXBox';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { isDocumentDriver, isElasticDriver } from '@/core/db/connectionAliases';
import { containerName } from '@/core/db/containerName';
import {
  buildElasticFilter,
  ElasticFilterConditions,
  elasticDocId,
  elasticDocPath,
  elasticQueryOf,
  sortField,
  toCurl
} from '@/core/db/elasticQuery';
import { buildMongoFilter, buildMongoSort } from '@/core/db/mongoQuery';
import { MongoFilterConditions } from '@/core/constants';
import BrowseActionBar from '@/components/common/BrowseActionBar/BrowseActionBar';
import BrowsePanelButton from '@/components/common/BrowseActionBar/BrowsePanelButton/BrowsePanelButton';
import { useContextMenu, useCurrentConnection } from '@/hooks';
import ContextMenu from '@/components/base/ContextMenu/ContextMenu';
import type { MenuType } from '@/components/base/ContextMenu/types';
import { canUseCli } from '@/core/auth/permissions';
import { openBottomPanel } from '@/core/bottomPanel';
import { useAuthStore } from '@/store/authStore/auth.store';
import type {
  NoSQLBrowseFilter,
  NoSQLBrowseSort,
  NoSQLCapability,
  NoSQLContainerSpec,
  NoSQLItem,
  NoSQLViewKind
} from '@/api/nosql/types';
import Filters from '@/components/common/Filters/Filters';
import Sorts from '@/components/common/Sorts/Sorts';
import { TOOL_TITLES } from '@/core/constants/nosqlTools';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';
import { useSelectedTab } from '@/hooks';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import type { BrowseTabType, FilterType } from '@/types/Tab';
import type { ColumnType } from '@/types/Data';
import { Box, Button, IconButton, Menu, MenuItem, Popover, Tooltip, Typography } from '@mui/material';
import InlineSqlEditor from '@/components/base/InlineSqlEditor/InlineSqlEditor';
import { setMongoContext } from '@/components/base/MongoEditor/mongoCompletions';
import { InlineQueryStackStyled, SubmitButtonStyled } from '@/components/base/InlineSqlEditor/InlineBar.styled';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import BulkDeleteDialog from './BulkDeleteDialog';
import ItemHeader from './ItemHeader';
import { itemFacts } from './itemMeta';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import KeyList from './KeyList';
import { buildKeyRows } from './keyTree';
import StatsDialog from './StatsDialog';
import ExplainDialog from './ExplainDialog';
import { tools } from '@/core/utils/tools';
import { useAiBridge } from '@/hooks/useAiBridge';
import { useFeaturePermissions } from '@/hooks/useFeaturePermissions';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { useBrowseActionStore } from '@/store/browseAction/browseAction.store';
import { useTransferStore } from '@/store/transfer/transfer.store';
import RecycleDialog from './RecycleDialog';
import MemberWindowView from './MemberWindowView';
import ElasticFilterBar from './ElasticFilterBar/ElasticFilterBar';
import ElasticTable from './ElasticTable/ElasticTable';
import MongoQuickFilter from './MongoQuickFilter/MongoQuickFilter';
import ItemView from './ItemView';
import { StatusBarStyled } from '@/components/common/DataGridStatusBar/StatusBar.styled';
import { StatusBarActionsStackStyled } from '@/components/common/DataGridStatusBar/StatusBarActions.styled';
import { shortcuts } from '@/core/utils';
import { isEnter } from '@/core/utils/keyboard';

const chordLabel = (label: string, command: string[]): string => `${label} (${command.join('+')})`;

const PAGE_SIZE = 100;
const DEFAULT_LIST_WIDTH = 320;

type Applied = { filter: string; filters: NoSQLBrowseFilter[]; sorts: NoSQLBrowseSort[]; projection?: string };
const NO_FILTER: Applied = { filter: '', filters: [], sorts: [] };

const has = (spec: NoSQLContainerSpec | undefined, cap: NoSQLCapability): boolean =>
  !!spec?.capabilities?.includes(cap);

/** Starter value per view; collection types need one element because most stores cannot hold empty ones. */
const STARTER: Record<string, unknown> = {
  text: '',
  document: '{}',
  fields: { field: 'value' },
  list: ['value'],
  set: ['member']
};

function createPayload(
  spec: NoSQLContainerSpec | undefined,
  kindId: string,
  id: string,
  fallbackView: NoSQLViewKind | undefined
): { id: string; view: NoSQLViewKind; value: unknown; meta?: Record<string, unknown> } {
  const kind = spec?.createKinds?.find((k) => k.id === (kindId || spec.createKinds?.[0]?.id));
  const view = kind?.view ?? fallbackView ?? 'text';
  const scored = kind?.id === 'zset';

  return {
    id,
    view,
    value: scored ? [{ member: 'member', score: 0 }] : STARTER[view],
    meta: kind ? { kind: kind.id } : undefined
  };
}

/** Reads a Mongo sort document ({"age": -1}) as ordered sorts; throws on anything else. */
const parseSort = (text: string): NoSQLBrowseSort[] => {
  if (!text.trim()) return [];
  const doc: unknown = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('sort');
  return Object.entries(doc).map(([field, dir]) => {
    if (dir !== 1 && dir !== -1) throw new Error('sort');
    return { field, desc: dir === -1 };
  });
};

const toApplied = (tab: BrowseTabType): Applied => ({
  filter: (tab.filters ?? [])
    .filter((f) => f.isActive)
    .map((f, i, all) => `${f.column} ${f.operator} "${f.value}"${i < all.length - 1 ? ` ${f.next}` : ''}`)
    .join(' '),
  filters: (tab.filters ?? [])
    .filter((f: FilterType) => f.isActive)
    .map((f) => ({ field: f.column, operator: f.operator, value: String(f.value), next: f.next })),
  sorts: (tab.sorts ?? []).filter((s) => s.isActive).map((s) => ({ field: s.column, desc: s.operator === 'DESC' }))
});

export default function Browse(): JSX.Element {
  const tab = useSelectedTab<BrowseTabType>();
  const qc = useQueryClient();
  const confirmDanger = useConfirmModalStore((state) => state.danger);
  const addToolTab = useTabStore((state) => state.addToolTab);
  const mode = useAuthStore((s) => s.mode);
  const user = useAuthStore((s) => s.user);
  const cliAllowed = canUseCli(mode, user);
  const connection = useCurrentConnection();
  const isDocs = isDocumentDriver(connection?.type);
  const isElastic = isElasticDriver(connection?.type);
  const listWidth = useSettingStore((s) => s.ui.browseListWidth);
  const updateUI = useSettingStore((s) => s.updateUI);

  const connectionId = Number(tab?.connectionId);
  const containerId = tab?.nodeId ?? '';

  const [applied, setApplied] = useState<Applied>(NO_FILTER);
  const [pattern, setPattern] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [newId, setNewId] = useState('');
  const [newKind, setNewKind] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [recycleOpen, setRecycleOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);
  const [elasticText, setElasticText] = useState('');
  const [projection, setProjection] = useState('');
  const [asTable, setAsTable] = useState(false);
  const [exactTotal, setExactTotal] = useState<number>();
  const importRef = useRef<HTMLInputElement>(null);
  const featurePerms = useFeaturePermissions();
  const aiAllowed = featurePerms.ai;
  const openMongoExport = useTransferStore((s) => s.openMongoExport);
  const openMongoImport = useTransferStore((s) => s.openMongoImport);
  const request = useBrowseActionStore((s) => s.request);
  const clearRequest = useBrowseActionStore((s) => s.clear);

  // The tree's context menu opens a collection's dialogs by asking here; take the request once this is its page.
  useEffect(() => {
    if (!request || request.containerId !== containerId) return;
    clearRequest();
    const open = { stats: setStatsOpen }[request.action];
    open(true);
  }, [request, containerId, clearRequest]);
  const { prefillChat } = useAiBridge();
  const removeTab = useTabStore((state) => state.removeTab);
  const reloadTree = useTreeStore((state) => state.reloadTree);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [createAnchor, setCreateAnchor] = useState<HTMLElement | null>(null);
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const [browsePanel, setBrowsePanel] = useState<'filter' | 'sort' | null>(null);
  const [listMenu, setListMenu] = useState<MenuType[]>([]);
  const { contextMenuPosition, handleContextMenu, handleCloseContextMenu } = useContextMenu();

  const { data: spec } = useQuery({
    queryKey: ['nosql', 'describe', connectionId, containerId],
    queryFn: () => api.nosql.describe(connectionId, containerId),
    enabled: !!tab
  });

  // The Mongo filter bar completes this collection's field names.
  useEffect(() => {
    if (spec?.filter !== 'query') return;
    setMongoContext({
      collections: [],
      fields: () => Promise.resolve([]),
      filterFields: (spec.fields ?? []).map((f) => f.name)
    });
    return () => setMongoContext(undefined);
  }, [spec]);

  const page = useInfiniteQuery({
    queryKey: ['nosql', 'browse', connectionId, containerId, applied],
    queryFn: ({ pageParam }) =>
      api.nosql.browse({ connectionId, containerId, cursor: pageParam, limit: PAGE_SIZE, ...applied }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
    enabled: !!tab && !!spec
  });

  // A list that is left unread holds a point in time on the cluster; give it back when the list or the tab goes away.
  const cursorRef = useRef('');
  useEffect(() => {
    cursorRef.current = page.data?.pages.at(-1)?.nextCursor ?? '';
  }, [page.data]);
  useEffect(() => {
    if (!isElastic) return;
    return () => {
      if (cursorRef.current) void api.nosql.closeCursor(connectionId, containerId, cursorRef.current);
      cursorRef.current = '';
      setExactTotal(undefined);
    };
  }, [isElastic, connectionId, containerId, applied]);

  const items = useMemo(() => page.data?.pages.flatMap((p) => p.items) ?? [], [page.data]);
  const rows = useMemo(
    () => buildKeyRows(items, spec?.listStyle === 'tree' ? spec.delimiter : '', expanded),
    [items, spec, expanded]
  );

  const { data: item } = useQuery({
    queryKey: ['nosql', 'item', connectionId, containerId, selectedId],
    queryFn: () => api.nosql.getItem({ connectionId, containerId, itemId: selectedId ?? '' }),
    enabled: !!selectedId
  });

  const refresh = async (): Promise<void> => {
    if (isElastic) {
      // Refetching would reread every loaded page from cursors the server has moved past; start the list again.
      if (cursorRef.current) void api.nosql.closeCursor(connectionId, containerId, cursorRef.current);
      setExactTotal(undefined);
      await qc.resetQueries({ queryKey: ['nosql', 'browse', connectionId, containerId] });
      await qc.invalidateQueries({ queryKey: ['nosql', 'describe', connectionId, containerId] });
    }
    await qc.invalidateQueries({ queryKey: ['nosql', 'browse', connectionId, containerId] });
    await qc.invalidateQueries({ queryKey: ['nosql', 'item', connectionId, containerId] });
  };

  const run = async (action: () => Promise<unknown>, successMessage?: string): Promise<void> => {
    try {
      const result = await action();
      if (result === undefined) return;
      await refresh();
      if (successMessage) toast.success(successMessage);
    } catch {
      toast.error(locales.action_failed);
    }
  };

  const save = (change: { value?: unknown; newId?: string; ttlSecs?: number }): Promise<void> => {
    // Elasticsearch refuses the write when the document is no longer the version that was opened.
    const meta = isElastic && item?.meta ? { seqNo: item.meta.seqNo, primaryTerm: item.meta.primaryTerm } : undefined;
    return run(
      () =>
        withSafeModeRetry(async (confirmed) => {
          await api.nosql.saveItem({
            connectionId,
            containerId,
            itemId: selectedId ?? '',
            change: { ...change, meta },
            confirmed
          });
          return true;
        }),
      locales.nosql_saved
    );
  };

  const insert = (): Promise<void> =>
    run(
      () =>
        withSafeModeRetry(async (confirmed) => {
          const id = await api.nosql.insertItem({
            connectionId,
            containerId,
            item: createPayload(spec, newKind, newId, items[0]?.view),
            confirmed
          });
          setNewId('');
          setSelectedId(id);
          return true;
        }),
      locales.nosql_saved
    );

  const remove = (id: string | null = selectedId): void => {
    if (!id) return;
    confirmDanger(locales.nosql_delete_item, locales.nosql_delete_confirm.replace('{id}', elasticDocId(id)), () => {
      void run(
        () =>
          withSafeModeRetry(async (confirmed) => {
            await api.nosql.deleteItems({ connectionId, containerId, itemIds: [id], confirmed });
            setSelectedId((current) => (current === id ? null : current));
            return true;
          }),
        locales.action_executed_successfully
      );
    });
  };

  // A document store generates the id when none is typed.
  const idOptional =
    (spec?.createKinds ?? []).find((k) => k.id === (newKind || spec?.createKinds?.[0]?.id))?.view === 'document';

  const memberView = has(spec, 'window') && ['hash', 'list', 'set', 'zset'].includes(String(item?.meta?.type));

  const columns = useMemo(
    () => (spec?.fields ?? []).map((f) => ({ name: f.name, type: f.types.join(' | ') }) as ColumnType),
    [spec]
  );

  const collectionName = containerName(containerId);

  const exportDocs = async (format: 'ndjson' | 'csv' = 'ndjson'): Promise<void> => {
    try {
      const blob = await api.nosql.exportCollection(connectionId, containerId, applied.filter || undefined, format);
      tools.fileDownload(blob, `${collectionName}.${format}`);
    } catch {
      toast.error(locales.action_failed);
    }
  };

  /** Uploads the file and follows its background job, so a large import neither blocks the app nor sits in memory. */
  const importFile = async (file: File): Promise<void> => {
    const name = file.name.toLowerCase();
    const format = name.endsWith('.csv') ? 'csv' : name.endsWith('.json') ? 'json' : 'ndjson';

    try {
      const jobId = await withSafeModeRetry((confirmed) =>
        api.nosql.importFile(connectionId, containerId, file, format, confirmed)
      );
      if (jobId === undefined) return;
      toast.info(locales.nosql_import_started);

      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const job = await api.job.detail(String(jobId));
        if (job.status === 'pending' || job.status === 'running') continue;

        await refresh();
        if (job.status === 'completed') {
          toast.success(locales.nosql_imported.replace('{n}', String(job.result?.successRows ?? 0)));
        } else {
          toast.error(locales.nosql_import_failed.replace('{message}', job.error ?? job.message));
        }
        return;
      }
    } catch {
      toast.error(locales.action_failed);
    }
  };

  const closeAfterStructureChange = async (): Promise<void> => {
    if (tab) removeTab(tab.id);
    await reloadTree(false);
  };

  const dropCollection = (): void =>
    confirmDanger(
      locales.nosql_drop_collection,
      locales.nosql_drop_collection_confirm.replace('{name}', collectionName),
      () => {
        void withSafeModeRetry(async (confirmed) => {
          await api.nosql.dropCollection(connectionId, containerId, confirmed);
          return true;
        }, connectionId)
          .then((done) => {
            if (!done) return;
            useTreeStore.getState().unpinNodes([containerId], connectionId);
            return closeAfterStructureChange();
          })
          .catch(() => toast.error(locales.action_failed));
      }
    );

  const allItems: { id: string; label: string; danger?: boolean; run: () => void }[] = [
    ...(spec?.tools ?? [])
      .filter((toolId) => toolId !== 'cli' || cliAllowed)
      .map((toolId) => ({
        id: toolId,
        label: TOOL_TITLES[toolId] ?? toolId,
        run: (): void => {
          if (toolId === 'cli') openBottomPanel('terminal');
          else void addToolTab(toolId, TOOL_TITLES[toolId] ?? locales.nosql_tool_unknown);
        }
      })),
    ...(has(spec, 'stats')
      ? [
          {
            id: 'stats',
            label: isElastic ? locales.es_stats_title : locales.nosql_stats_title,
            run: (): void => setStatsOpen(true)
          }
        ]
      : []),
    ...(aiAllowed
      ? [
          {
            id: 'ai-collection',
            label: isElastic ? locales.es_ask_index : isDocs ? locales.ai_ask_collection : locales.ai_ask_database,
            run: (): void => {
              const message = `Tell me about ${isElastic ? 'the index' : isDocs ? 'the collection' : 'the Redis database'} ${containerId}.`;
              prefillChat(message, true, { input: message });
            }
          },
          ...(selectedId
            ? [
                {
                  id: 'ai-item',
                  label: locales.ai_ask_item,
                  run: (): void => {
                    const message = isDocs
                      ? `Explain the document with _id ${elasticDocId(selectedId)} in ${containerId}.`
                      : `Explain the key ${selectedId} in ${containerId}.`;
                    prefillChat(message, true, { input: message });
                  }
                }
              ]
            : [])
        ]
      : []),
    ...(has(spec, 'transfer')
      ? [
          { id: 'export', label: locales.nosql_export, run: (): void => void exportDocs('ndjson') },
          { id: 'export-csv', label: locales.nosql_export_csv, run: (): void => void exportDocs('csv') },
          { id: 'import', label: locales.nosql_import, run: (): void => importRef.current?.click() }
        ]
      : []),
    ...(has(spec, 'collection-admin')
      ? [{ id: 'drop', label: locales.nosql_drop_collection, danger: true, run: dropCollection }]
      : []),
    ...(has(spec, 'indexes')
      ? [{ id: 'explain', label: locales.nosql_explain, run: (): void => setExplainOpen(true) }]
      : []),
    ...(has(spec, 'recycle')
      ? [{ id: 'recycle', label: locales.nosql_recycle_title, run: (): void => setRecycleOpen(true) }]
      : []),
    ...(isElastic
      ? [
          {
            id: 'curl',
            label: locales.es_copy_search_curl,
            run: (): void => {
              const sort = applied.sorts.map((s) => ({ [s.field]: s.desc ? 'desc' : 'asc' }));
              void copyText(
                toCurl(clusterUri, 'POST', `/${encodeURIComponent(containerId)}/_search`, {
                  size: PAGE_SIZE,
                  query: elasticQueryOf(applied.filter),
                  ...(sort.length ? { sort } : {}),
                  ...(applied.projection ? { _source: applied.projection.split(',').map((f) => f.trim()) } : {})
                })
              );
            }
          }
        ]
      : []),
    ...(has(spec, 'bulk-delete-pattern') && applied.filter && applied.filter !== '*'
      ? [{ id: 'bulk', label: locales.nosql_bulk_delete, danger: true, run: (): void => setBulkOpen(true) }]
      : [])
  ];

  const total = page.data?.pages[0]?.total;
  const totalCapped = page.data?.pages[0]?.totalCapped === true;
  const countExactly = async (): Promise<void> => {
    try {
      setExactTotal((await api.nosql.bulkDeletePreview(connectionId, containerId, applied.filter || '*')).count);
    } catch {
      toast.error(locales.action_failed);
    }
  };

  // Document stores: the everyday tools of a collection are icons here; Schema, Indexes and Aggregate are nodes under it in the tree; the
  // menu keeps what belongs to the connection (terminal, server, recently deleted), the assistant and bulk delete.
  const docsToolbar: { id: string; label: string; icon: keyof typeof IconTypes; run: () => void }[] = isDocs
    ? [
        ...(has(spec, 'transfer') && featurePerms.export
          ? [
              {
                id: 'export',
                label: locales.export,
                icon: 'export' as const,
                run: (): void => openMongoExport(connectionId, containerId)
              }
            ]
          : []),
        ...(has(spec, 'transfer') && featurePerms.import
          ? [
              {
                id: 'import',
                label: locales.import,
                icon: 'import' as const,
                run: (): void => openMongoImport(connectionId, containerId)
              }
            ]
          : []),
        ...(has(spec, 'indexes')
          ? [
              {
                id: 'explain',
                label: locales.nosql_explain,
                icon: 'search' as const,
                run: (): void => setExplainOpen(true)
              }
            ]
          : [])
      ]
    : [];
  const DOCS_MENU_IDS = new Set(['cli', 'server', 'stats', 'ai-collection', 'ai-item', 'recycle', 'curl', 'bulk']);
  const moreItems = isDocs
    ? allItems.filter((m) => DOCS_MENU_IDS.has(m.id) && (isElastic || m.id !== 'stats'))
    : allItems;

  const clusterUri = connection?.options && 'uri' in connection.options ? (connection.options.uri ?? '') : '';

  const copyText = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(locales.copied);
    } catch {
      toast.error(locales.action_failed);
    }
  };

  /** What a right-click on one document (or key) offers; the same actions as the footer and toolbar, for that row. */
  const rowMenu = (target: NoSQLItem): MenuType[] => [
    {
      name: isDocs ? locales.nosql_copy_id : locales.nosql_copy_key_name,
      icon: 'copy',
      action: (): void => void copyText(elasticDocId(target.id))
    },
    ...(isElastic
      ? [
          {
            name: locales.es_copy_curl,
            icon: 'terminal' as const,
            action: (): void => void copyText(toCurl(clusterUri, 'GET', elasticDocPath(containerId, target.id)))
          }
        ]
      : []),
    ...(isDocs
      ? [
          {
            name: locales.nosql_copy_document,
            icon: 'code' as const,
            action: (): void =>
              void api.nosql
                .getItem({ connectionId, containerId, itemId: target.id })
                .then((full) =>
                  copyText(typeof full.value === 'string' ? full.value : JSON.stringify(full.value, null, 2))
                )
                .catch(() => toast.error(locales.action_failed))
          }
        ]
      : []),
    ...(aiAllowed
      ? [
          {
            name: locales.ai_ask_short,
            icon: 'sparkles' as const,
            action: (): void => {
              const message = isDocs
                ? `Explain the document with _id ${elasticDocId(target.id)} in ${containerId}.`
                : `Explain the key ${target.id} in ${containerId}.`;
              prefillChat(message, true, { input: message });
            }
          }
        ]
      : []),
    ...(has(spec, 'delete')
      ? [
          { name: 'separator', separator: true },
          {
            name: locales.nosql_delete_item,
            icon: 'delete' as const,
            destructive: true,
            action: (): void => remove(target.id)
          }
        ]
      : [])
  ];

  /** What a right-click on the empty part of the list offers. */
  const panelMenu = (): MenuType[] => [
    ...(has(spec, 'insert')
      ? [
          {
            name: isDocs ? locales.nosql_new_document : locales.nosql_new_key,
            icon: 'plus' as const,
            action: (): void => setCreateAnchor(newButtonRef.current)
          }
        ]
      : []),
    ...(!memberView ? [{ name: locales.refresh, icon: 'refresh' as const, action: (): void => void refresh() }] : []),
    ...(isDocs && has(spec, 'transfer') && (featurePerms.export || featurePerms.import)
      ? [
          { name: 'separator', separator: true },
          ...(featurePerms.export
            ? [
                {
                  name: locales.tree_mongo_export,
                  icon: 'export' as const,
                  action: (): void => openMongoExport(connectionId, containerId)
                }
              ]
            : []),
          ...(featurePerms.import
            ? [
                {
                  name: locales.tree_mongo_import,
                  icon: 'import' as const,
                  action: (): void => openMongoImport(connectionId, containerId)
                }
              ]
            : [])
        ]
      : [])
  ];

  const openListMenu = (event: React.MouseEvent, target: NoSQLItem | null): void => {
    if (target) setSelectedId(target.id);
    const items = target ? rowMenu(target) : panelMenu();
    if (items.length === 0) return;
    setListMenu(items.map((entry) => ({ ...entry, closeBeforeAction: true })));
    handleContextMenu(event);
  };

  if (!tab) return <></>;

  const applyText = (text: string): void => setApplied({ ...NO_FILTER, filter: text });

  const applyQuickFilter = (filter: string): void => {
    setApplied((previous) => ({ ...previous, filter }));
  };

  const applyFields = (): void => setApplied(toApplied(useTabStore.getState().selectedTab<BrowseTabType>() ?? tab));

  const applyBuilder = (kind: 'filter' | 'sort'): void => {
    const current = useTabStore.getState().selectedTab<BrowseTabType>() ?? tab;
    if (kind === 'filter') {
      const fields = spec?.fields ?? [];
      const filter = isElastic
        ? buildElasticFilter(current.filters ?? [], fields)
        : buildMongoFilter(current.filters ?? []);
      if (isElastic) setElasticText(filter);
      applyQuickFilter(filter);
    } else if (isElastic) {
      const sorts = (current.sorts ?? [])
        .filter((s) => s.isActive && s.column)
        .map((s) => ({ field: sortField(s.column, spec?.fields ?? []), desc: s.operator === 'DESC' }));
      setApplied((previous) => ({ ...previous, sorts }));
    } else {
      const sort = buildMongoSort(current.sorts ?? []);
      setApplied((previous) => ({ ...previous, sorts: parseSort(sort) }));
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }} data-testid='browse-tab'>
      <BrowseActionBar
        input={
          <>
            {isElastic && (
              <ElasticFilterBar
                value={elasticText}
                fields={spec?.fields ?? []}
                onChange={setElasticText}
                onApply={applyQuickFilter}
              />
            )}
            {spec?.filter === 'query' && !isElastic && <MongoQuickFilter onApply={applyQuickFilter} />}
            {spec?.filter === 'pattern' && (
              <InlineQueryStackStyled direction='row' data-testid='browse-filter-bar'>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <InlineSqlEditor
                    language='plaintext'
                    placeholder={locales.nosql_filter_pattern}
                    value={pattern}
                    onChange={setPattern}
                    onEnter={applyText}
                  />
                </Box>
                <SubmitButtonStyled
                  variant='contained'
                  aria-label={locales.nosql_run}
                  data-testid='browse-filter-run'
                  onClick={(): void => applyText(pattern)}
                >
                  <CustomIcon type='check' size='s' />
                </SubmitButtonStyled>
              </InlineQueryStackStyled>
            )}
          </>
        }
      >
        {spec?.filter === 'query' && (
          <>
            <BrowsePanelButton
              kind='filter'
              open={browsePanel === 'filter'}
              count={Number(!!applied.filter)}
              onClick={() => setBrowsePanel(browsePanel === 'filter' ? null : 'filter')}
            />
            <BrowsePanelButton
              kind='sort'
              open={browsePanel === 'sort'}
              count={applied.sorts.length}
              onClick={() => setBrowsePanel(browsePanel === 'sort' ? null : 'sort')}
            />
          </>
        )}
        {isElastic && (
          <Tooltip title={asTable ? locales.es_view_list : locales.es_view_table}>
            <IconButton
              aria-label={asTable ? locales.es_view_list : locales.es_view_table}
              data-testid='browse-view-toggle'
              onClick={(): void => setAsTable(!asTable)}
            >
              <CustomIcon type={asTable ? 'code' : 'grid'} size='s' />
            </IconButton>
          </Tooltip>
        )}
        {docsToolbar.map((t) => (
          <Tooltip key={t.id} title={t.label}>
            <IconButton aria-label={t.label} data-testid={`browse-action-${t.id}`} onClick={t.run}>
              <CustomIcon type={t.icon} size='s' />
            </IconButton>
          </Tooltip>
        ))}
        {moreItems.length > 0 && (
          <Tooltip title={locales.nosql_more_actions}>
            <IconButton aria-label={locales.nosql_more_actions} onClick={(e): void => setMoreAnchor(e.currentTarget)}>
              <CustomIcon type='ellipsisVertical' size='s' />
            </IconButton>
          </Tooltip>
        )}
        <Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={(): void => setMoreAnchor(null)}>
          {moreItems.map((m) => (
            <MenuItem
              key={m.id}
              sx={m.danger ? { color: 'error.main' } : undefined}
              onClick={(): void => {
                setMoreAnchor(null);
                m.run();
              }}
            >
              {m.label}
            </MenuItem>
          ))}
        </Menu>
      </BrowseActionBar>
      {spec?.filter === 'fields' && (
        <Box data-testid='browse-fields-filter'>
          <Filters columns={columns} onApply={applyFields} />
          <Sorts columns={columns} onApply={applyFields} />
          {applied.filter && (
            <Typography variant='caption' color='text.secondary' data-testid='browse-generated-query'>
              {locales.nosql_generated_query}: <code>{applied.filter}</code>
            </Typography>
          )}
        </Box>
      )}
      {browsePanel === 'filter' && (
        <Box data-testid='browse-filter-panel'>
          <Filters
            columns={columns}
            operators={isElastic ? ElasticFilterConditions : MongoFilterConditions}
            onApply={() => applyBuilder('filter')}
          />
          {isElastic && (
            <Box
              component='form'
              sx={{ px: 1, pb: 1, maxWidth: 480 }}
              onSubmit={(e): void => {
                e.preventDefault();
                setApplied((previous) => ({ ...previous, projection: projection.trim() || undefined }));
              }}
            >
              <FieldInput
                fullWidth
                label={locales.es_projection}
                placeholder='title,user.name'
                value={projection}
                onChange={(e): void => setProjection(e.target.value)}
                inputProps={{ 'aria-label': 'es-projection' }}
              />
            </Box>
          )}
        </Box>
      )}
      {browsePanel === 'sort' && (
        <Box data-testid='browse-sort-panel'>
          <Sorts columns={columns} onApply={() => applyBuilder('sort')} />
        </Box>
      )}
      <Popover
        open={!!createAnchor}
        anchorEl={createAnchor}
        onClose={(): void => setCreateAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 2, width: 340, display: 'flex', flexDirection: 'column', gap: 1.5 }} data-testid='create-popover'>
          <Typography variant='subtitle2' color='textTitle'>
            {isDocs ? locales.nosql_new_document : locales.nosql_new_key}
          </Typography>
          {(spec?.createKinds?.length ?? 0) > 0 && (
            <SelectInput
              label={locales.nosql_key_type}
              testId='new-item-kind'
              value={newKind || spec?.createKinds?.[0]?.id}
              options={(spec?.createKinds ?? []).map((k) => ({ value: k.id, label: k.label }))}
              onChange={(o): void => setNewKind(String((o as { value: unknown }).value))}
            />
          )}
          <FieldInput
            autoFocus
            fullWidth
            label={locales.nosql_item_id}
            placeholder={locales.nosql_key_placeholder}
            value={newId}
            onChange={(e): void => setNewId(e.target.value)}
            onKeyDown={(e): void => {
              if (isEnter(e) && (newId || idOptional)) void insert().then(() => setCreateAnchor(null));
            }}
            inputProps={{ 'aria-label': 'new-item-id' }}
          />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, pt: 0.5 }}>
            <Button onClick={(): void => setCreateAnchor(null)}>{locales.cancel}</Button>
            <Button
              variant='contained'
              disabled={!newId && !idOptional}
              onClick={(): void => void insert().then(() => setCreateAnchor(null))}
            >
              {locales.nosql_create}
            </Button>
          </Box>
        </Box>
      </Popover>

      {statsOpen && (
        <StatsDialog
          title={isElastic ? locales.es_stats_title : locales.nosql_stats_title}
          connectionId={connectionId}
          containerId={containerId}
          onClose={(): void => setStatsOpen(false)}
        />
      )}
      <input
        ref={importRef}
        type='file'
        hidden
        accept='.json,.ndjson,.jsonl,.csv'
        data-testid='import-file'
        onChange={(e): void => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void importFile(file);
        }}
      />
      {explainOpen && (
        <ExplainDialog
          connectionId={connectionId}
          containerId={containerId}
          filter={applied.filter}
          sorts={applied.sorts}
          onClose={(): void => setExplainOpen(false)}
        />
      )}
      {recycleOpen && (
        <RecycleDialog
          connectionId={connectionId}
          onClose={(): void => setRecycleOpen(false)}
          onRestored={(): void => void refresh()}
        />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          connectionId={connectionId}
          containerId={containerId}
          pattern={applied.filter}
          onClose={(): void => setBulkOpen(false)}
          onStarted={(): void => {
            setSelectedId(null);
            void refresh();
          }}
        />
      )}
      {asTable && (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }} data-testid='browse-table'>
          <ElasticTable
            items={items}
            loading={page.isFetching}
            onPick={(id): void => {
              setSelectedId(id);
              setAsTable(false);
            }}
          />
          {page.hasNextPage && (
            <Button disabled={page.isFetchingNextPage} onClick={(): void => void page.fetchNextPage()}>
              {locales.nosql_load_more}
            </Button>
          )}
        </Box>
      )}
      <Box sx={{ display: asTable ? 'none' : 'flex', flex: 1, minHeight: 0 }}>
        <ResizableXBox
          direction='rtl'
          width={listWidth}
          defaultWidth={DEFAULT_LIST_WIDTH}
          maxWidth={Math.round(window.innerWidth * 0.7)}
          sx={{ flexShrink: 0, borderRight: 1, borderColor: 'divider' }}
          onChange={(width): void => updateUI({ browseListWidth: Math.max(width, 160) })}
        >
          <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ flex: 1, minHeight: 0 }}>
              <KeyList
                rows={rows}
                expanded={expanded}
                selectedId={selectedId}
                loading={page.isFetching}
                onSelect={(it): void => setSelectedId(it.id)}
                onContextMenu={openListMenu}
                onToggle={(folder): void => {
                  const next = new Set(expanded);
                  if (!next.delete(folder)) next.add(folder);
                  setExpanded(next);
                }}
              />
            </Box>
            {page.hasNextPage && (
              <Button fullWidth disabled={page.isFetchingNextPage} onClick={(): void => void page.fetchNextPage()}>
                {locales.nosql_load_more}
              </Button>
            )}
          </Box>
        </ResizableXBox>

        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }} data-testid='browse-item-view'>
          {item ? (
            <>
              <ItemHeader
                item={item}
                canRename={has(spec, 'rename')}
                canTtl={has(spec, 'ttl')}
                onRename={(to): void => {
                  void save({ newId: to }).then(() => setSelectedId(to));
                }}
                onTtl={(seconds): void => void save({ ttlSecs: seconds })}
              />
              <Box sx={{ flex: 1, minHeight: 0 }}>
                {memberView ? (
                  <MemberWindowView
                    key={item.id}
                    item={item}
                    connectionId={connectionId}
                    containerId={containerId}
                    editable={has(spec, 'edit') && !item.meta?.readonly}
                    statusSlot={statusSlot}
                  />
                ) : (
                  <ItemView
                    key={item.view === 'document' ? item.id : `${item.id}:${JSON.stringify(item.value)}`}
                    item={item}
                    editable={has(spec, 'edit') && !item.meta?.readonly}
                    onSave={(value): void => void save({ value })}
                    tree={
                      has(spec, 'doc-tree') && item.view === 'document'
                        ? {
                            connectionId,
                            containerId,
                            onMutated: (): void =>
                              void qc.invalidateQueries({ queryKey: ['nosql', 'item', connectionId, containerId] })
                          }
                        : undefined
                    }
                  />
                )}
              </Box>
            </>
          ) : (
            <Typography sx={{ p: 2 }} color='text.secondary'>
              {locales.nosql_select_item}
            </Typography>
          )}
        </Box>
      </Box>

      <ContextMenu menu={listMenu} contextMenu={contextMenuPosition} onClose={handleCloseContextMenu} />

      <StatusBarStyled direction='row' data-testid='browse-footer'>
        <StatusBarActionsStackStyled sx={{ width: 'auto', gap: 0.5 }}>
          {has(spec, 'insert') && (
            <Tooltip title={isDocs ? locales.nosql_new_document : locales.nosql_new_key}>
              <IconButton
                aria-label={isDocs ? locales.nosql_new_document : locales.nosql_new_key}
                data-testid='new-key-button'
                ref={newButtonRef}
                onClick={(e): void => setCreateAnchor(e.currentTarget)}
              >
                <CustomIcon type='plus' size='s' />
              </IconButton>
            </Tooltip>
          )}
          {has(spec, 'delete') && (
            <Tooltip title={locales.nosql_delete_item}>
              <span>
                <IconButton aria-label={locales.nosql_delete_item} disabled={!item} onClick={(): void => remove()}>
                  <CustomIcon type='mines' size='s' />
                </IconButton>
              </span>
            </Tooltip>
          )}
          {!memberView && (
            <Tooltip title={chordLabel(locales.refresh, shortcuts.reloadTab.command)}>
              <IconButton
                aria-label={locales.refresh}
                data-testid='browse-refresh'
                onClick={(): void => void refresh()}
              >
                <CustomIcon type='refresh' size='s' />
              </IconButton>
            </Tooltip>
          )}
        </StatusBarActionsStackStyled>
        <Box
          ref={setStatusSlot}
          sx={{
            display: 'flex',
            flex: 1,
            minWidth: 0,
            pl: 1,
            ml: 1,
            borderLeft: memberView ? 1 : 0,
            borderColor: 'divider'
          }}
        />
        <Box sx={{ display: 'flex', gap: 2, minWidth: 0 }}>
          {itemFacts(item).map((fact) => (
            <Typography key={fact} variant='caption' color='text.secondary' noWrap>
              {fact}
            </Typography>
          ))}
          <Typography variant='caption'>
            {locales.nosql_loaded_count.replace('{count}', String(items.length))}
            {total !== undefined && (
              <span data-testid='browse-total'>
                {` / ${exactTotal === undefined && totalCapped ? '≥ ' : ''}${(exactTotal ?? total).toLocaleString()}`}
              </span>
            )}
          </Typography>
          {totalCapped && exactTotal === undefined && (
            <Button sx={{ py: 0, minHeight: 0 }} onClick={(): void => void countExactly()}>
              {locales.es_count_exactly}
            </Button>
          )}
        </Box>
      </StatusBarStyled>
    </Box>
  );
}
