import type { SqlDocument } from '@/core/tauri/types';
import { create } from 'zustand';

/** What the disk has for a tab whose file changed under unsaved edits, or was removed. */
export const useSqlDisk = create<{ byTab: Record<string, SqlDocument | 'missing'> }>(() => ({ byTab: {} }));

export const setSqlDisk = (id: string, state?: SqlDocument | 'missing'): void => {
  const { byTab } = useSqlDisk.getState();
  if (byTab[id] === state) return;
  const next = { ...byTab };
  if (state) next[id] = state;
  else delete next[id];
  useSqlDisk.setState({ byTab: next });
};
