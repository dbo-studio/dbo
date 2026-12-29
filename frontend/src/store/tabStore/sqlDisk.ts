import { editorText, isSqlDirty, sqlBinding } from '@/core/sqlFiles/binding';
import { sqlIo } from '@/core/sqlFiles/io';
import { isDownloadPath } from '@/core/sqlFiles/webFiles';
import locales from '@/locales';
import { toast } from 'sonner';
import { setSqlDisk, useSqlDisk } from './sqlDisk.store';
import { bindDocument, isSavingSql, sqlTab, updateSqlTab } from './sqlDocuments';
import { useTabStore } from './tab.store';

const checking = new Set<string>();

/** Compares a tab's file with the disk: reloads a clean tab, asks about one with unsaved edits. */
export const checkSqlFile = async (id: string): Promise<void> => {
  const file = sqlTab(id)?.file;
  if (!file || isDownloadPath(file.path) || isSavingSql(id) || checking.has(id)) return;
  // A save or reload that finished while we were waiting makes the answer stale.
  const current = (): boolean => sqlTab(id)?.file === file && !isSavingSql(id);
  checking.add(id);
  try {
    const io = await sqlIo();
    const stat = await io.statSqlFile(file.path);
    if (!current()) return;
    if (stat.mtimeMs === file.mtimeMs) return setSqlDisk(id);
    const known = useSqlDisk.getState().byTab[id];
    if (known && known !== 'missing' && known.mtimeMs === stat.mtimeMs && sqlTab(id)?.dirty) return;

    const doc = await io.readSqlFile(file.path);
    if (!current()) return;
    // Synced folders touch files without changing them.
    if (doc.encoding === file.encoding && doc.eol === file.eol && !isSqlDirty(file, editorText(doc.text))) {
      updateSqlTab(id, { file: { ...file, mtimeMs: doc.mtimeMs, readOnly: doc.readOnly } });
      return setSqlDisk(id);
    }
    if (sqlTab(id)?.dirty) return setSqlDisk(id, doc);
    const tab = bindDocument(doc, id);
    if (tab) toast.info(locales.sql_file_reloaded.replace('{name}', tab.name));
  } catch (error) {
    if (error === 'NotFound' && current()) setSqlDisk(id, 'missing');
  } finally {
    checking.delete(id);
  }
};

/** Keeps the edits and accepts the version on disk as seen, so the next save replaces it. */
export const keepSqlEdits = (id: string): void => {
  const doc = useSqlDisk.getState().byTab[id];
  const format = sqlTab(id)?.file;
  if (!doc || doc === 'missing' || !format) return;
  const file = sqlBinding(doc, format, editorText(doc.text));
  // A pending conversion to UTF-8 is an unsaved change even when the text is the same.
  if (doc.encoding !== format.encoding) file.savedLength = -1;
  updateSqlTab(id, { file, dirty: isSqlDirty(file, useTabStore.getState().getQuery(id)) });
  setSqlDisk(id);
};
