import type { MenuType } from '@/components/base/ContextMenu/types.ts';
import locales from '@/locales';
import { useTabStore } from '@/store/tabStore/tab.store.ts';
import { tabPane } from '@/store/tabStore/tabs';
import type { TabType } from '@/types';
import { useMemo } from 'react';
import { useRemoveTab } from './useRemoveTab';
import { useSqlFileMenu } from './useSqlFileMenu';

export const usePanelTabMenu = (tab: TabType): MenuType[] => {
  const selectedTabId = useTabStore((state) => state.selectedTabId);
  const getTabs = useTabStore((state) => state.getTabs);

  const moveTabToPane = useTabStore((state) => state.moveTabToPane);
  const { handleRemoveTab } = useRemoveTab();
  const fileMenu = useSqlFileMenu(tab);

  const menu = useMemo<MenuType[]>(
    () => [
      ...fileMenu,
      {
        name: tab && tabPane(tab) === 1 ? locales.move_to_left_pane : locales.split_right,
        action: (): void => {
          if (!tab) return;
          moveTabToPane(tab.id, tabPane(tab) === 1 ? 0 : 1);
        },
        closeAfterAction: true
      },
      {
        name: locales.close,
        action: (): void => {
          if (!tab) return;
          handleRemoveTab(tab.id).catch(() => undefined);
        },
        closeAfterAction: true
      },
      {
        name: locales.close_other_tabs,
        action: (): void => {
          for (const t of getTabs()) {
            if (t.id !== selectedTabId) {
              handleRemoveTab(t.id).catch(() => undefined);
            }
          }
        },
        closeAfterAction: true
      },
      {
        name: locales.close_all,
        action: (): void => {
          for (const t of getTabs()) {
            handleRemoveTab(t.id).catch(() => undefined);
          }
        },
        closeAfterAction: true
      }
    ],
    [fileMenu, tab, selectedTabId, getTabs, handleRemoveTab, moveTabToPane]
  );

  return menu;
};
