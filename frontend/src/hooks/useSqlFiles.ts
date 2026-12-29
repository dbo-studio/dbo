import { useSwitchConnection } from '@/hooks/useSwitchConnection';
import { bindDocument, tabAtPath } from '@/store/tabStore/sqlDocuments';
import type { EditorTabType } from '@/types';
import { sqlIo } from '@/core/sqlFiles/io';
import { commands, streams, type SqlDocument } from '@/core/tauri';
import { tools } from '@/core/utils';
import locales from '@/locales';
import { isDatabasePath, useOpenDatabaseFile } from '@/hooks/useOpenDatabaseFile';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useEffect } from 'react';
import { toast } from 'sonner';

const isSqlPath = (path: string): boolean => path.toLowerCase().endsWith('.sql');

// Native open events can arrive before a connection exists. Keep metadata with the text.
const waiting = new Map<string, SqlDocument>();
const flushWaiting = (): void => {
  if (!useConnectionStore.getState().currentConnectionId) return;
  for (const [path, doc] of waiting) {
    waiting.delete(path);
    bindDocument(doc);
  }
};

let focusExisting: ((tab: EditorTabType) => Promise<void>) | undefined;
export const openSqlPaths = async (paths: string[]): Promise<void> => {
  const io = await sqlIo();
  for (const path of paths) {
    try {
      const open = tabAtPath(path);
      if (open && focusExisting) {
        await focusExisting(open);
        continue;
      }
      const doc = await io.readSqlFile(path);
      void io.rememberSqlFile(doc.path).catch(() => undefined);
      const duplicate = tabAtPath(doc.path);
      if (duplicate && focusExisting) {
        await focusExisting(duplicate);
        continue;
      }
      if (!waiting.has(doc.path)) waiting.set(doc.path, doc);
      if (useConnectionStore.getState().currentConnectionId) flushWaiting();
      else toast.info(locales.open_sql_file_select_connection);
    } catch (error) {
      toast.error(
        error === 'TooLarge'
          ? locales.sql_file_too_large
          : error === 'NotFound'
            ? locales.sql_file_not_found
            : locales.open_sql_file_failed
      );
    }
  }
};

export const pickAndOpenSqlFile = async (): Promise<void> => {
  try {
    await openSqlPaths(await (await sqlIo()).chooseSqlFiles());
  } catch {
    toast.error(locales.open_sql_file_failed);
  }
};

/**
 * Opens .sql files handed to the app by the OS (double-click, "Open with", argv)
 * and those picked via File > Open SQL File. Mount inside Layout after boot.
 */
export const useSqlFiles = (): void => {
  const { openDatabaseFile } = useOpenDatabaseFile();
  // The listener is registered once; the ref keeps it calling the latest handler.
  const { switchConnection } = useSwitchConnection();
  const switchRef = useLatestRef(switchConnection);
  const openDatabaseRef = useLatestRef(openDatabaseFile);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    focusExisting = async (tab) => {
      const store = useConnectionStore.getState();
      if (String(store.currentConnectionId) !== String(tab.connectionId)) {
        const conn = store.connections?.find((c) => String(c.id) === String(tab.connectionId));
        if (!conn) throw new Error('Connection unavailable');
        await switchRef.current(conn);
        if (String(useConnectionStore.getState().currentConnectionId) !== String(tab.connectionId)) return;
      }
      useTabStore.getState().switchTab(tab.id);
    };
    const drain = () =>
      commands
        .takePendingOpenFiles()
        .then(openSqlPaths)
        .catch(() => undefined);

    void (async () => {
      if (!(await tools.isTauri())) {
        return;
      }
      const stop = await streams.files.onOpen(() => void drain());
      if (disposed) {
        stop();
        return;
      }
      unlisten = stop;
      await drain();
    })();

    const unsubscribe = useConnectionStore.subscribe(flushWaiting);
    let unlistenDrop: (() => void) | undefined;

    void (async () => {
      if (!(await tools.isTauri())) {
        return;
      }
      const stop = await streams.files.onDrop((paths) => {
        void openSqlPaths(paths.filter(isSqlPath));
        paths.filter(isDatabasePath).forEach((path) => void openDatabaseRef.current(path));
      });
      if (disposed) {
        stop();
        return;
      }
      unlistenDrop = stop;
    })();

    return () => {
      disposed = true;
      focusExisting = undefined;
      unsubscribe();
      unlisten?.();
      unlistenDrop?.();
    };
  }, [openDatabaseRef, switchRef]);
};
