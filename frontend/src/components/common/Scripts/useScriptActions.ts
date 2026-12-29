import { commands } from '@/core/tauri';
import locales from '@/locales';
import { openSqlPaths } from '@/hooks/useSqlFiles';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { checkSqlFile } from '@/store/tabStore/sqlDisk';
import { moveSqlTab, tabAtPath } from '@/store/tabStore/sqlDocuments';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

export type ScriptActions = {
  addFolder: () => void;
  removeFolder: (path: string) => void;
  reveal: (path: string) => void;
  remove: (path: string, name: string) => void;
  /** Both resolve to whether it worked, so the name dialog stays open on an error. */
  create: (folder: string, name: string) => Promise<boolean>;
  rename: (path: string, name: string) => Promise<boolean>;
};

const explain = (error: unknown): void => {
  toast.error(
    error === 'Exists'
      ? locales.script_exists
      : error === 'InvalidPath'
        ? locales.script_invalid_name
        : locales.action_failed
  );
};

export function useScriptActions(): ScriptActions {
  const queryClient = useQueryClient();
  const confirm = useConfirmModalStore((state) => state.danger);

  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    try {
      await work();
      await queryClient.invalidateQueries({ queryKey: ['scripts'] });
      return true;
    } catch (error) {
      explain(error);
      return false;
    }
  };

  return {
    addFolder: () => void run(commands.addScriptFolder),
    removeFolder: (path) => void run(() => commands.removeScriptFolder(path)),
    reveal: (path) => void run(() => commands.revealScript(path)),
    remove: (path, name) =>
      confirm(locales.script_delete, locales.script_delete_confirm.replace('{name}', name), () => {
        void run(async () => {
          await commands.deleteScript(path);
          const open = tabAtPath(path);
          if (open) void checkSqlFile(open.id);
        });
      }),
    create: (folder, name) =>
      run(async () => {
        await openSqlPaths([await commands.createScript(folder, name)]);
      }),
    rename: (path, name) =>
      run(async () => {
        moveSqlTab(path, await commands.renameScript(path, name));
      })
  };
}
