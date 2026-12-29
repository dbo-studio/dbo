import { indexedDBService } from '@/core/indexedDB/indexedDB.service';
import { editorText, isSqlDirty, isSqlEditor, sqlBinding, sqlFileName } from '@/core/sqlFiles/binding';
import { sqlIo } from '@/core/sqlFiles/io';
import type { SqlDocument, SqlFormat } from '@/core/tauri/types';
import locales from '@/locales';
import type { EditorTabType, TabType } from '@/types';
import { toast } from 'sonner';
import { setSqlDisk } from './sqlDisk.store';
import { useTabStore } from './tab.store';

type SqlIo = Awaited<ReturnType<typeof sqlIo>>;

export const sqlTab = (id?: string): EditorTabType | undefined => {
  const tabs = useTabStore.getState();
  const tab = tabs.tabs.find((t) => t.id === (id ?? tabs.selectedTabId));
  return isSqlEditor(tab) ? tab : undefined;
};

export const tabAtPath = (path: string): EditorTabType | undefined => editorTabs().find((t) => t.file?.path === path);

export const editorTabs = (): EditorTabType[] => useTabStore.getState().tabs.filter(isSqlEditor);

export const updateSqlTab = (id: string, patch: Partial<EditorTabType>): void => {
  const { tabs, updateTabs } = useTabStore.getState();
  updateTabs(tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)) as TabType[]);
};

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
  updateSqlTab(id, saved);
  setSqlDisk(id);
  return saved;
};

export const reloadSqlFile = async (id: string): Promise<boolean> => {
  const tab = sqlTab(id);
  if (!tab?.file) return false;
  const initial = useTabStore.getState().getQuery(id);
  try {
    const doc = await (await sqlIo()).readSqlFile(tab.file.path);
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
export const isSavingSql = (id: string): boolean => pending.has(id);

/** The picker already confirmed replacing the file, so what it has now is what may be replaced. */
async function replacing(io: SqlIo, path: string, id?: string): Promise<{ path: string; expected?: number }> {
  try {
    const stat = await io.statSqlFile(path);
    const open = tabAtPath(stat.path);
    if (open && open.id !== id) throw new Error('AlreadyOpen');
    return { path: stat.path, expected: stat.mtimeMs };
  } catch (error) {
    if (error !== 'NotFound') throw error;
    return { path };
  }
}

const withSqlExtension = (name: string): string => (name.toLowerCase().endsWith('.sql') ? name : name + '.sql');
const fileNameFor = (name: string): string =>
  withSqlExtension(name.replace(/[^\p{L}\p{N}_. -]/gu, '').trim() || 'query');

async function save(id: string, copy: boolean, force: boolean): Promise<boolean> {
  const tab = sqlTab(id);
  if (!tab) return false;
  const source = tab.file;
  if (source?.encoding === 'other' && !copy) {
    toast.error(locales.sql_file_convert_first);
    return false;
  }
  const format: SqlFormat = {
    encoding: !source || source.encoding === 'other' ? 'utf-8' : source.encoding,
    eol: source?.eol ?? 'LF'
  };
  try {
    const io = await sqlIo();
    let path: string | undefined;
    if (copy || !source) {
      path = (await io.chooseSqlDestination(source ? sqlFileName(source.path) : fileNameFor(tab.name))) ?? undefined;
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
      const chosen = copy || !source ? await replacing(io, path, id) : { path, expected: source.mtimeMs };
      if (sqlTab(id)?.file !== source) return false;
      const text = useTabStore.getState().getQuery(id);
      const info = await io.writeSqlFile(chosen.path, text, format, chosen.expected, force);
      if (copy || !source) void io.rememberSqlFile(info.path).catch(() => undefined);
      const live = sqlTab(id);
      if (!live || live.file !== source) return false;
      const file = sqlBinding(info, format, text);
      const dirty = isSqlDirty(file, useTabStore.getState().getQuery(id));
      updateSqlTab(id, { name: sqlFileName(file.path), file, dirty });
      setSqlDisk(id);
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
            : error === 'TooLarge'
              ? locales.sql_file_too_large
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

/** Writes text to a file the user picks, without binding a tab to it. */
export async function exportSqlFile(name: string, text: string, format: SqlFormat): Promise<SqlDocument | undefined> {
  try {
    const io = await sqlIo();
    const picked = await io.chooseSqlDestination(fileNameFor(name));
    if (!picked) return;
    if (tabAtPath(picked) || writingPaths.has(picked)) {
      toast.error(locales.sql_file_already_open);
      return;
    }
    writingPaths.add(picked);
    try {
      const { path, expected } = await replacing(io, picked);
      const info = await io.writeSqlFile(path, text, format, expected);
      void io.rememberSqlFile(info.path).catch(() => undefined);
      toast.success(locales.sql_file_saved.replace('{name}', sqlFileName(info.path)));
      return { ...info, ...format, text };
    } finally {
      writingPaths.delete(picked);
    }
  } catch {
    toast.error(locales.sql_file_export_failed);
  }
}

/** Saves a copy of the tab under a new name and opens it, leaving the original as it is. */
export async function duplicateSqlFile(id: string): Promise<void> {
  const tab = sqlTab(id);
  if (!tab) return;
  const encoding = !tab.file || tab.file.encoding === 'other' ? 'utf-8' : tab.file.encoding;
  const name = tab.name.replace(/\.sql$/i, '') + ' copy';
  const doc = await exportSqlFile(name, useTabStore.getState().getQuery(id), { encoding, eol: tab.file?.eol ?? 'LF' });
  if (doc) bindDocument(doc);
}

/** Makes a file in another encoding editable. The disk changes on the next save, so the tab stays unsaved until then. */
export const convertSqlToUtf8 = (id: string): void => {
  const file = sqlTab(id)?.file;
  if (!file) return;
  updateSqlTab(id, { file: { ...file, encoding: 'utf-8', detected: undefined, savedLength: -1 }, dirty: true });
};

/** Points the open tab at a file's new name. */
export const moveSqlTab = (from: string, to: string): void => {
  const tab = tabAtPath(from);
  if (tab?.file) updateSqlTab(tab.id, { name: sqlFileName(to), file: { ...tab.file, path: to } });
};

const LARGE_CHARS = 5 * 1024 * 1024;
/** Big scripts open without highlighting and checks, which would freeze the editor. */
export const isLargeSql = (text: string): boolean => text.length > LARGE_CHARS;
