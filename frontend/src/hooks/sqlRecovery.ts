import { commands, type SqlDraft } from '@/core/tauri/commands';
import { indexedDBService } from '@/core/indexedDB/indexedDB.service';
import { getActiveUserId } from '@/core/storage/userScope';
import { isSqlEditor } from '@/core/sqlFiles/binding';
import { tools } from '@/core/utils';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { editorTabs, saveSqlFile, sqlTab } from '@/store/tabStore/sqlDocuments';
import { useTabStore } from '@/store/tabStore/tab.store';
import { toast } from 'sonner';
import { create } from 'zustand';

const scope = () =>
  'workspace-' +
  Array.from(new TextEncoder().encode(getActiveUserId() ?? 'local'), (n) => n.toString(16).padStart(2, '0')).join('');
const dirtyTabs = () => editorTabs().filter((tab) => tab.dirty);
let queue = Promise.resolve();
let last: SqlDraft[] | undefined;
let failed = false;
let quitting = false;

function checkpoint(discard = false): Promise<void> {
  const owner = scope();
  const drafts = discard
    ? []
    : dirtyTabs().map((tab) => ({ tab, id: tab.id, text: useTabStore.getState().getQuery(tab.id) }));
  if (
    last &&
    last.length === drafts.length &&
    drafts.every((item, i) => item.tab === last?.[i].tab && item.text === last[i].text)
  )
    return queue;
  last = drafts;
  queue = queue.then(async () => {
    try {
      await commands.sqlRecovery(owner, drafts);
      failed = false;
    } catch (error) {
      last = undefined;
      if (!failed)
        toast.error(
          error === 'TooLarge'
            ? 'SQL recovery exceeds 50 MB. Save your changes.'
            : 'Could not back up SQL changes. Save your changes.'
        );
      failed = true;
    }
  });
  return queue;
}

export async function restoreSql(): Promise<void> {
  if (!(await tools.isTauri())) return;
  last = undefined;
  const owner = scope();
  try {
    await queue;
    await indexedDBService.hydrateTabQueries();
    const items = await commands.sqlRecovery(owner);
    if (owner !== scope() || !items?.length) return;
    const store = useTabStore.getState();
    const tabs = [...store.tabs];
    let restored = false;
    for (const { tab, id, text } of items) {
      if (!isSqlEditor(tab) || tab.id !== id) continue;
      const i = tabs.findIndex((t) => t.id === id);
      const current = tabs[i];
      if (current && (!isSqlEditor(current) || !current.dirty)) continue;
      if (!current) tabs.push({ ...tab, dirty: true });
      if (!current || !indexedDBService.hasTabQuery(id)) indexedDBService.saveTabQuery(id, text);
      restored = true;
    }
    if (restored) {
      store.updateTabs(tabs);
      toast.info('Restored unsaved changes');
    }
  } catch {
    toast.error('Could not restore unsaved SQL changes');
  }
}

/** With "reopen files" off, a new launch starts without last session's files. Unsaved edits always come back. */
export async function closeLastSessionFiles(): Promise<void> {
  if (!(await tools.isTauri())) return;
  // Lives as long as the window, so a page reload is not a new launch.
  const key = 'sql-files-launched:' + scope();
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, '1');
  if (useSettingStore.getState().general.reopenSqlFiles) return;
  for (const tab of editorTabs()) if (tab.file && !tab.dirty) useTabStore.getState().removeTab(tab.id);
}

export function monitorSql(): () => void {
  let previous = '';
  const sync = () => {
    if (quitting) return;
    const key = dirtyTabs()
      .map((tab) => tab.id)
      .join(',');
    if (key === previous) return;
    const removed = previous.split(',').some((id) => id && !sqlTab(id)?.dirty);
    previous = key;
    void commands.sqlDirty(Boolean(key));
    if (removed) void checkpoint();
  };
  sync();
  const unsubscribe = useTabStore.subscribe(sync);
  const timer = setInterval(() => {
    if (!quitting && (previous || last?.length)) void checkpoint();
  }, 2500);
  return () => {
    unsubscribe();
    clearInterval(timer);
    // The quit prompt goes away with this page; the recovery copy brings unsaved SQL back.
    void commands.sqlDirty(false);
  };
}

type Decision = 'save' | 'discard' | 'cancel';
type Prompt = { names: string[]; resolve: (choice: Decision) => void };
export const useSqlPrompt = create<{ prompt?: Prompt }>(() => ({}));
let tail = Promise.resolve();
export function guardSql(ids: string[]): Promise<boolean> {
  const run = tail.then(async () => {
    const dirty = dirtyTabs().filter((tab) => ids.includes(tab.id));
    if (!dirty.length) return true;
    const initial = dirty.map((tab) => useTabStore.getState().getQuery(tab.id));
    const decision = await new Promise<Decision>((resolve) =>
      useSqlPrompt.setState({
        prompt: {
          names: dirty.map((t) => t.name),
          resolve: (choice) => {
            useSqlPrompt.setState({ prompt: undefined });
            resolve(choice);
          }
        }
      })
    );
    if (decision === 'cancel') return false;
    if (decision === 'save') {
      for (const tab of dirty) if (sqlTab(tab.id)?.dirty && !(await saveSqlFile(tab.id))) return false;
      return ids.every((id) => !sqlTab(id)?.dirty);
    }
    return dirty.every((tab, i) => initial[i] === useTabStore.getState().getQuery(tab.id));
  });
  tail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function quitSql(): Promise<void> {
  const ids = dirtyTabs().map((tab) => tab.id);
  let allow = false;
  try {
    if (!(await guardSql(ids)) || dirtyTabs().some((t) => !ids.includes(t.id))) return;
    quitting = true;
    const discarded = new Map(dirtyTabs().map((tab) => [tab.id, useTabStore.getState().getQuery(tab.id)]));
    await checkpoint(true);
    const current = useTabStore.getState();
    if (failed || dirtyTabs().some((tab) => discarded.get(tab.id) !== current.getQuery(tab.id))) {
      last = undefined;
      return;
    }
    if (current.selectedTabId && discarded.has(current.selectedTabId)) current.switchTab(null);
    current.updateTabs(current.tabs.filter((tab) => !discarded.has(tab.id)));
    for (const id of discarded.keys()) current.removeQuery(id);
    allow = true;
  } finally {
    quitting = false;
    await commands.resolveSqlExit(allow);
  }
}
