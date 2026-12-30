import { useLayoutMode } from '@/hooks/useLayoutMode';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useEffect } from 'react';

/** In the overlay layout the side panels cover the page, so it starts with both closed; a wider window gets them back. */
export const useResponsiveSidebar = (): void => {
  const { useSidebarOverlay } = useLayoutMode();
  const updateUI = useSettingStore((state) => state.updateUI);

  useEffect(() => {
    if (!useSidebarOverlay) {
      return;
    }

    const before = useSettingStore.getState().ui.sidebar;
    updateUI({ sidebar: { ...before, showLeft: false, showRight: false } });

    return (): void => {
      const { sidebar } = useSettingStore.getState().ui;
      updateUI({ sidebar: { ...sidebar, showLeft: before.showLeft, showRight: before.showRight } });
    };
  }, [useSidebarOverlay, updateUI]);
};
