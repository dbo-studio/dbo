import { useRemoveTab } from '@/components/common/Panels/hooks/useRemoveTab';
import api from '@/api';
import { openExternal } from '@/core/help/openExternal';
import { openDocs } from '@/core/help/openDocs';
import { openSettings } from '@/core/settings/openSettings';
import { streams } from '@/core/tauri';
import { tools } from '@/core/utils';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { monitorSql, quitSql } from './sqlRecovery';
import { shortcuts } from '@/core/utils/shortcuts';
import { commands } from '@/core/tauri';
import { editorTabs, saveSqlFile, sqlTab } from '@/store/tabStore/sqlDocuments';
import { pickAndOpenSqlFile } from './useSqlFiles';

/**
 * Bridges native app-menu clicks to existing React/store actions.
 * Must be mounted only after desktop boot succeeds (inside Layout).
 */
export const useDesktopMenu = () => {
  const [recent, setRecent] = useState<string[]>([]);
  const updateUI = useSettingStore((state) => state.updateUI);
  const addEditorTab = useTabStore((state) => state.addEditorTab);
  const reloadTree = useTreeStore((state) => state.reloadTree);
  const { handleRemoveTab } = useRemoveTab();

  useEffect(() => {
    const saveEditors = async (action: string) => {
      if (action === 'saveSqlAll') {
        for (const tab of editorTabs()) {
          if (sqlTab(tab.id)?.dirty && !(await saveSqlFile(tab.id))) break;
        }
      } else {
        const tab = sqlTab();
        if (tab) await saveSqlFile(tab.id, action === 'saveSqlAs');
      }
    };
    const onKey = (event: KeyboardEvent) => {
      const action = ['saveSqlAll', 'saveSqlAs', 'saveSql'].find((key) => shortcuts[key]?.shortcut(event));
      if (!action || (!sqlTab() && action !== 'saveSqlAll')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void saveEditors(action);
    };
    const controller = new AbortController();
    let stopMonitor: (() => void) | undefined;
    let unlisten: (() => void) | undefined;

    void (async () => {
      if (!(await tools.isTauri())) {
        return;
      }

      if (controller.signal.aborted) return;
      stopMonitor = monitorSql();
      window.addEventListener('keydown', onKey, { capture: true, signal: controller.signal });
      unlisten = await streams.menu.onAction((id) => {
        switch (id) {
          case 'newConnection':
            updateUI({ showAddConnection: true, duplicateConnectionId: undefined });
            break;
          case 'newTab':
            addEditorTab();
            break;
          case 'openSqlFile':
            void pickAndOpenSqlFile().catch(() => undefined);
            break;
          case 'quitSql':
            void quitSql();
            break;
          case 'saveSql':
          case 'saveSqlAs':
          case 'saveSqlAll':
            void saveEditors(id);
            break;
          case 'recentSql':
            void commands.recentSqlFiles().then((paths) => {
              if (!paths?.length) return toast.info('No recent SQL files');
              setRecent(paths);
            });
            break;
          case 'closeTab': {
            const selectedTabId = useTabStore.getState().selectedTabId;
            if (selectedTabId) {
              void handleRemoveTab(selectedTabId);
            }
            break;
          }
          case 'openSettings':
            openSettings({ section: 0 });
            break;
          case 'openShortcuts':
            openSettings({ section: 2 });
            break;
          case 'openAbout':
            openSettings({ section: 5 });
            break;
          case 'checkUpdates':
            void (async () => {
              const known = useSettingStore.getState().general.release;
              if (known?.url) {
                await openExternal(known.url);
                return;
              }
              try {
                const response = await api.config.getCheckUpdate();
                if (response.name !== useSettingStore.getState().general.version) {
                  useSettingStore.getState().updateGeneral({ release: response });
                  return;
                }
                toast.success(locales.you_are_up_to_date);
              } catch {
                toast.error(locales.action_failed);
              }
            })();
            break;
          case 'refreshTree':
            void reloadTree(false).catch(() => undefined);
            break;
          case 'openDocumentation':
            void openDocs();
            break;
          default:
            break;
        }
      });
    })();

    return () => {
      stopMonitor?.();
      controller.abort();
      unlisten?.();
    };
  }, [addEditorTab, handleRemoveTab, reloadTree, updateUI]);
  return { recent, setRecent };
};
