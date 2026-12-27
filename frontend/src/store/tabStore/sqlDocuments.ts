import { indexedDBService } from '@/core/indexedDB/indexedDB.service';
import { editorText, isSqlDirty, isSqlEditor, sqlBinding, sqlFileName } from '@/core/sqlFiles/binding';
import { commands, type SqlDocument, type SqlFormat } from '@/core/tauri';
import locales from '@/locales';
import type { EditorTabType } from '@/types';
import { toast } from 'sonner';
import { useTabStore } from './tab.store';

export const sqlTab = (id?: string): EditorTabType | undefined => {
  const tabs = useTabStore.getState();
  const tab = tabs.tabs.find((t) => t.id === (id ?? tabs.selectedTabId));
  return isSqlEditor(tab) ? tab : undefined;
};

export const tabAtPath = (path: string): EditorTabType | undefined => editorTabs().find((t) => t.file?.path === path);

export const editorTabs = (): EditorTabType[] => useTabStore.getState().tabs.filter(isSqlEditor);

export const bindDocument = (doc: SqlDocument, id?: string): EditorTabType | undefined => {
  const text = editorText(doc.text);
  const file = sqlBinding(doc, doc, text);
  const store = useTabStore.getState();
  if (!id) {
    const open = tabAtPath(doc.path);
    if (open) {
      store.switchTab(open.id);
      return open;
    }
    const added = store.addEditorTab(text, { forceNew: true, file }) as EditorTabType;
    void indexedDBService.flushTabQuery(added.id);
    return added;
  }
  const tab = sqlTab(id);
  if (!tab) return;
  store.updateQuery(text, id);
  const saved = { ...tab, name: sqlFileName(file.path), file, dirty: false, textRevision: (tab.textRevision ?? 0) + 1 };
  useTabStore.getState().updateTabs(useTabStore.getState().tabs.map((item) => (item.id === id ? saved : item)));
  return saved;
};

export const reloadSqlFile = async (id: string): Promise<boolean> => {
  const tab = sqlTab(id);
  if (!tab?.file) return false;
  const initial = useTabStore.getState().getQuery(id);
  try {
    const doc = await commands.readSqlFile(tab.file.path);
    if (sqlTab(id)?.file !== tab.file || useTabStore.getState().getQuery(id) !== initial) return false;
    const rebound = bindDocument(doc, id);
    if (rebound) await indexedDBService.flushTabQuery(id);
    return !!rebound;
  } catch {
    toast.error(locales.open_sql_file_failed);
    return false;
  }
};

const pending = new Map<string, Promise<boolean>>();
const writingPaths = new Set<string>();

async function save(id: string, copy: boolean, force: boolean): Promise<boolean> {
  const tab = sqlTab(id);
  if (!tab) return false;
  const source = tab.file;
  const format: SqlFormat = source ?? { encoding: 'utf-8', eol: 'LF' };
  let path: string | undefined;
  try {
    if (copy || !source) {
      const name = source ? sqlFileName(source.path) : tab.name.replace(/[^a-zA-Z0-9_. -]/g, '').trim() || 'query';
      path =
        (await commands.chooseSqlDestination(name.toLowerCase().endsWith('.sql') ? name : name + '.sql')) ?? undefined;
      if (!path) return false;
    } else path = source.path;
    const target = tabAtPath(path);
    if ((target && target.id !== id) || writingPaths.has(path)) {
      toast.error(locales.sql_file_already_open);
      return false;
    }
    const destination = path;
    writingPaths.add(destination);
    try {
      let expected = source?.mtimeMs;
      // The picker already confirmed replacing the file, also when it is this tab's own.
      if (copy || !source) {
        try {
          const stat = await commands.statSqlFile(path);
          expected = stat.mtimeMs;
          path = stat.path;
          const existing = tabAtPath(path);
          if (existing && existing.id !== id) throw new Error('AlreadyOpen');
        } catch (error) {
          if (error !== 'NotFound') throw error;
          expected = undefined;
        }
      }
      if (sqlTab(id)?.file !== source) return false;
      const text = useTabStore.getState().getQuery(id);
      const info = await commands.writeSqlFile(path, text, format, expected, force);
      const live = sqlTab(id);
      if (!live || live.file !== source) return false;
      const file = sqlBinding(info, format, text);
      const state = useTabStore.getState();
      const dirty = isSqlDirty(file, state.getQuery(id));
      state.updateTabs(state.tabs.map((t) => (t.id === id ? { ...t, name: sqlFileName(file.path), file, dirty } : t)));
      await indexedDBService.flushTabQuery(id);
      return !sqlTab(id)?.dirty;
    } finally {
      writingPaths.delete(destination);
    }
  } catch (error) {
    const message =
      error === 'Changed'
        ? locales.sql_file_changed
        : error === 'NotFound'
          ? locales.sql_file_missing
          : error === 'ReadOnly'
            ? locales.sql_file_read_only
            : locales.sql_file_save_failed;
    if (error === 'Changed' && !copy && source) {
      toast.error(message, {
        duration: 15000,
        action: { label: locales.sql_file_overwrite, onClick: () => void saveSqlFile(id, false, true) },
        cancel: { label: locales.sql_file_reload, onClick: () => void reloadSqlFile(id) }
      });
      return false;
    }
    toast.error(message, {
      action: {
        label: locales.sql_file_save_as,
        onClick: () => {
          void saveSqlFile(id, true);
        }
      }
    });
    return false;
  }
}

export function saveSqlFile(id: string, copy = false, force = false): Promise<boolean> {
  const running = pending.get(id);
  if (running) return running;
  const task = save(id, copy, force).finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}
