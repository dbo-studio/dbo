import { isSqlEditor } from '@/core/sqlFiles/binding';
import { checkSqlFile } from '@/store/tabStore/sqlDisk';
import { editorTabs } from '@/store/tabStore/sqlDocuments';
import { selectPaneSelectedTab } from '@/store/tabStore/tab.store';
import { useEffect } from 'react';

const INTERVAL_MS = 5000;

/** Looks for edits made by other programs: every open file on window focus, the visible ones every 5 seconds. */
export const useSqlDiskWatch = (): void => {
  useEffect(() => {
    const checkAll = (): void => editorTabs().forEach((tab) => void checkSqlFile(tab.id));
    const checkVisible = (): void => {
      if (document.visibilityState !== 'visible') return;
      for (const pane of [0, 1] as const) {
        const tab = selectPaneSelectedTab(pane);
        if (isSqlEditor(tab)) void checkSqlFile(tab.id);
      }
    };
    checkAll();
    window.addEventListener('focus', checkAll);
    const timer = setInterval(checkVisible, INTERVAL_MS);
    return () => {
      window.removeEventListener('focus', checkAll);
      clearInterval(timer);
    };
  }, []);
};
