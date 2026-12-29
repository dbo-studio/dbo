import { create } from 'zustand';

/** Index dialogs that the object tree and an index's own page both open. */
type ElasticDialog = { kind: 'delete' | 'copy'; connectionId: number; index: string };

type ElasticDialogState = {
  dialog: ElasticDialog | null;
  open: (dialog: ElasticDialog) => void;
  close: () => void;
};

export const useElasticDialogStore = create<ElasticDialogState>()((set) => ({
  dialog: null,
  open: (dialog): void => set({ dialog }),
  close: (): void => set({ dialog: null })
}));
