import type { SqlBinding } from '@/types/Tab';
import type { TabMode } from '@/core/enums';
import type { PaneId, SelectedByPane } from './tabs';
import type {
  BackupSection,
  BackupTabType,
  BrowseTabType,
  CollectionPanel,
  CollectionTabType,
  ToolTabType,
  QuestionTabType,
  DashboardTabType,
  DiagramTabType,
  FilterType,
  SettingsTabType,
  SortType,
  TabType
} from '@/types/Tab';

export type TabStore = {
  tabs: TabType[];
  selectedTabId: string | undefined;
  selectedByPane: SelectedByPane;
  focusedPane: PaneId;
  selectedTab: <T extends TabType>() => T | undefined;
  reset: () => void;
  getTabs: () => TabType[];
  updateTabs: (tabs: TabType[]) => void;
  updateSelectedTab: (selectedTab: TabType | undefined) => void;
  reorderTabs: (activeId: string, overId: string) => void;
  moveTabToPane: (tabId: string, pane: PaneId, overId?: string) => void;
  splitRight: (tabId: string) => void;
  focusPane: (pane: PaneId) => void;
};

export type TabFilterSlice = {
  upsertFilters: (filter: FilterType) => void;
  removeFilter: (filter: FilterType) => void;
  updateFilters: (filters: FilterType[]) => void;
};

export type TabSortSlice = {
  upsertSorts: (sort: SortType) => void;
  removeSort: (sort: SortType) => void;
  updateSorts: (sorts: SortType[]) => void;
};

export type AddSettingsTabOptions = {
  section?: number;
  aiTab?: 'providers' | 'mcp';
  query?: string;
  highlightId?: string;
};

export type AddBackupTabOptions = {
  section?: BackupSection;
  connectionId?: string | number;
  database?: string;
  scheduleId?: number | 'new';
};

export type TabSettingSlice = {
  addDataTab: (table: string, id: string, editable?: boolean) => TabType;
  addObjectTab: (title: string, nodeId: string, action: string, mode: TabMode) => TabType;
  addBrowseTab: (name: string, containerId: string) => BrowseTabType;
  addCollectionTab: (containerId: string, panel: CollectionPanel, name: string) => CollectionTabType;
  addToolTab: (toolId: string, name: string) => ToolTabType;
  addEditorTab: (query?: string, options?: { forceNew?: boolean; file?: SqlBinding }) => TabType;
  addDiagramTab: (args: { database: string; schema: string; focusTables?: string[] }) => DiagramTabType;
  addDashboardTab: (dashboard: { id: number; name: string }) => DashboardTabType;
  addQuestionTab: (
    question: { name: string } & (
      { id: number; draft?: never } | { id?: never; draft: NonNullable<QuestionTabType['draft']> }
    )
  ) => QuestionTabType;
  addSettingsTab: (options?: AddSettingsTabOptions) => SettingsTabType;
  addBackupTab: (options?: AddBackupTabOptions) => BackupTabType;
  removeTab: (tabId: string) => TabType | null | undefined;
  switchTab: (tabId: string | null) => void;
  handleAddNewTab: (tabs: TabType[], newTab: TabType) => TabType;
};

export type TabQuerySlice = {
  getQuery: (tabId?: string) => string;
  updateQuery: (query: string, tabId?: string) => void;
  removeQuery: (tabId: string) => void;
  clearStoredQueries: () => void;
};

export type TabDataSlice = {
  updateColumns: (columns: string[]) => void;
};
