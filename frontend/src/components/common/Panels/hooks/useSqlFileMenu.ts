import type { MenuType } from '@/components/base/ContextMenu/types.ts';
import { isSqlEditor } from '@/core/sqlFiles/binding';
import { isDownloadPath, isWebPath } from '@/core/sqlFiles/webFiles';
import { commands } from '@/core/tauri';
import { guardSql } from '@/hooks/sqlRecovery';
import { useSaveToLibrary } from '@/hooks/useSaveToLibrary';
import locales from '@/locales';
import { duplicateSqlFile, reloadSqlFile, saveSqlFile } from '@/store/tabStore/sqlDocuments';
import type { TabType } from '@/types';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { useCopyToClipboard } from 'usehooks-ts';

/** File entries of an SQL editor tab's menu; empty for other tabs. */
export const useSqlFileMenu = (tab: TabType): MenuType[] => {
  const saveToLibrary = useSaveToLibrary();
  const [, copy] = useCopyToClipboard();

  return useMemo<MenuType[]>(() => {
    if (!isSqlEditor(tab)) return [];
    const { id, file } = tab;
    const item = (name: string, action: () => void): MenuType => ({ name, action, closeBeforeAction: true });
    // Reload drops unsaved edits, so it offers to save them first.
    const reload = async (): Promise<void> => {
      if (await guardSql([id])) await reloadSqlFile(id);
    };

    return [
      item(file ? locales.save : locales.sql_file_save_to_file, () => void saveSqlFile(id)),
      ...(file ? [item(locales.sql_file_save_as, () => void saveSqlFile(id, true))] : []),
      ...(file && !isDownloadPath(file.path) ? [item(locales.sql_file_reload, () => void reload())] : []),
      ...(file && !isWebPath(file.path)
        ? [
            item(locales.script_reveal, () => {
              commands.revealScript(file.path).catch(() => toast.error(locales.action_failed));
            }),
            item(locales.sql_file_copy_path, () => {
              void copy(file.path).then((copied) => copied && toast.success(locales.copied));
            })
          ]
        : []),
      item(locales.sql_file_save_to_library, () => void saveToLibrary(id)),
      ...(file ? [item(locales.sql_file_duplicate, () => void duplicateSqlFile(id))] : []),
      { name: 'file-separator', separator: true }
    ];
  }, [tab, saveToLibrary, copy]);
};
