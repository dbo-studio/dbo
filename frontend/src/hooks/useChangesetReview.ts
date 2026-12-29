import api from '@/api';
import { TabMode } from '@/core/enums';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';
import locales from '@/locales';
import { isOpen, useChangesetStore } from '@/store/changesetStore/changeset.store';
import { useDataStore } from '@/store/dataStore/data.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import type { AiChangeset, AiChangesetOpStatus, SchemaChangeOp } from '@/types';
import { useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { useState } from 'react';
import { toast } from 'sonner';

type ChangesetReview = {
  changeset: AiChangeset | undefined;
  openCount: number;
  /** Names of the tables the open ops drop, which the user types before applying. */
  dropConfirm: string | undefined;
  previewQueries: string[] | undefined;
  isPreviewing: boolean;
  isApplying: boolean;
  openPreview: () => Promise<void>;
  closePreview: () => void;
  apply: () => Promise<void>;
  /** Replaces an op's definition; the op goes back to pending. */
  edit: (position: number, op: SchemaChangeOp) => Promise<void>;
  /** Turns what was applied into a new changeset of compensating SQL, reviewed and applied from the review bar. */
  undo: () => Promise<void>;
  isUndoing: boolean;
  /** Accepts, rejects or resets one op, or every open op when `position` is omitted. */
  review: (status: Exclude<AiChangesetOpStatus, 'applied' | 'failed'>, position?: number) => Promise<void>;
};

/**
 * Review flow for an agent-proposed schema changeset, which lives on the
 * server: per-op accept/reject, SQL preview, then apply through the Safe Mode
 * gate. Nothing reaches the database before the user applies.
 */
export const useChangesetReview = (changesetId: number): ChangesetReview => {
  const queryClient = useQueryClient();
  const changeset = useChangesetStore((state) => state.changesets[changesetId]);
  const upsert = useChangesetStore((state) => state.upsert);
  const [preview, setPreview] = useState<{ queries: string[]; version: string }>();
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);

  const undo = async (): Promise<void> => {
    if (!changeset) return;
    setIsUndoing(true);
    try {
      upsert([await api.aiChat.undoChangeset(changeset)]);
      toast.success(locales.ai_undo_ready);
    } catch {
      /* the API layer shows the error */
    } finally {
      setIsUndoing(false);
    }
  };

  const review: ChangesetReview['review'] = async (status, position) => {
    if (changeset) upsert([await api.aiChat.reviewChangeset(changeset, status, position)]);
  };

  const edit: ChangesetReview['edit'] = async (position, op) => {
    if (changeset) upsert([await api.aiChat.editChangesetOp(changeset, position, op)]);
  };

  const openPreview = async (): Promise<void> => {
    if (!changeset) return;
    setIsPreviewing(true);
    try {
      setPreview(await api.aiChat.previewChangeset(changeset));
    } finally {
      setIsPreviewing(false);
    }
  };

  const apply = async (): Promise<void> => {
    if (!changeset || !preview) return;
    setIsApplying(true);
    try {
      const result = await withSafeModeRetry((confirmed) =>
        api.aiChat.applyChangeset(changeset, preview.version, !!confirmed)
      );
      if (!result) return;

      upsert([result]);
      setPreview(undefined);

      const failed = result.ops.find((op) => op.status === 'failed');
      if (failed) {
        toast.error(failed.error ?? locales.ai_changeset_failed);
      } else {
        toast.success(locales.ai_changeset_applied);
      }

      await useTreeStore.getState().reloadTree(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['schema-diagram'] }),
        queryClient.invalidateQueries({ queryKey: ['autocomplete'] }),
        queryClient.invalidateQueries({ queryKey: ['ai_autocomplete'] }),
        // A MongoDB or Redis change moves documents and keys that an open Browse tab lists.
        queryClient.invalidateQueries({ queryKey: ['nosql'] })
      ]);

      const grid = useDataStore.getState();
      // Running the query again drops unsaved edits, so a grid that has some waits for the user's own refresh.
      const hasEdits = [grid.editedRows, grid.removedRows, grid.unSavedRows].some((rows) => rows.length > 0);
      if (useTabStore.getState().selectedTab()?.mode === TabMode.Data && !hasEdits) grid.toggleReRunQuery();
    } catch (error) {
      // The proposal changed after the preview: show it as it is now, to review again.
      if (axios.isAxiosError(error) && error.response?.status === 409) {
        setPreview(undefined);
        upsert(await api.aiChat.getChangesets(changeset.chatId));
        return;
      }
      throw error;
    } finally {
      setIsApplying(false);
    }
  };

  return {
    changeset,
    openCount: changeset?.ops.filter((op) => isOpen(op.status)).length ?? 0,
    dropConfirm:
      changeset?.ops
        .filter((op) => op.op === 'drop_table' && isOpen(op.status))
        .map((op) => op.table)
        .join(', ') || undefined,
    previewQueries: preview?.queries,
    isPreviewing,
    isApplying,
    openPreview,
    closePreview: () => setPreview(undefined),
    apply,
    undo,
    isUndoing,
    edit,
    review
  };
};
