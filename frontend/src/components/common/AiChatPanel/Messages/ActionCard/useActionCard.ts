import api from '@/api';
import { tools } from '@/core/utils/tools';
import { resolveSafeModeGate } from '@/core/utils/safeModeGate';
import { useJob } from '@/hooks/useJob';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { IDLE_SESSION } from '@/store/aiStore/slices/aiSession.slice';
import type { AiAction } from '@/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

type UseActionCardReturn = {
  action: AiAction;
  /** No review now: one is being sent, or the turn still streams and its actions are only saved when it ends. */
  locked: boolean;
  review: (approve: boolean, confirmName?: string, passphrase?: string) => Promise<void>;
  /** Set once there is a finished backup to download. */
  download?: () => Promise<void>;
};

/**
 * The live state of an action card. A review result is kept in the query cache, so the card shows it again when it
 * mounts anew; the stored message only catches up when the chat is reloaded.
 */
export const useActionCard = (initial: AiAction): UseActionCardReturn => {
  const chatId = useAiStore((state) => state.currentChat?.id ?? 0);
  const streaming = useAiStore((state) => (state.sessions[chatId] ?? IDLE_SESSION).streaming.status === 'streaming');
  const queryClient = useQueryClient();
  // The streamed action is part of the key, so its review result stays with this card.
  const queryKey = ['ai-action', chatId, initial];
  const { data: action = initial } = useQuery({
    queryKey: ['ai-action', chatId, initial],
    queryFn: () => initial,
    initialData: initial,
    staleTime: Infinity
  });
  const [busy, setBusy] = useState(false);

  const backupJobId = action.kind === 'backup' ? (action.jobId ?? null) : null;
  const { job: backupJob } = useJob(backupJobId);
  const sourceConnectionId = action.source?.connectionId ?? 0;
  const { data: artifact } = useQuery({
    queryKey: ['ai-action-artifact', sourceConnectionId, backupJobId],
    queryFn: async () =>
      (await api.backup.history(sourceConnectionId)).find((item) => item.jobId === backupJobId) ?? null,
    enabled: backupJobId !== null && backupJob?.status === 'completed'
  });

  const review = async (approve: boolean, confirmName = '', passphrase = ''): Promise<void> => {
    const run = (): Promise<AiAction> =>
      api.aiChat.reviewAction(chatId, action.id, { approve, confirmName, passphrase: passphrase || undefined });

    setBusy(true);
    try {
      let next: AiAction | undefined;
      try {
        next = await run();
      } catch (error) {
        // Safe Mode may ask for its password; the action is still pending, so approve again once unlocked.
        if (await resolveSafeModeGate(error, action.target?.connectionId)) next = await run();
      }
      if (next) queryClient.setQueryData(queryKey, next);
    } catch {
      /* the api layer already toasted */
    } finally {
      setBusy(false);
    }
  };

  const artifactId = action.kind === 'download' ? action.artifactId : artifact?.id;
  const fileName = action.fileName ?? artifact?.fileName ?? 'backup';
  const download =
    artifactId === undefined
      ? undefined
      : async (): Promise<void> => {
          try {
            tools.fileDownload(await api.backup.download(artifactId), fileName);
          } catch {
            toast.error(locales.download_failed);
          }
        };

  return { action, locked: busy || streaming, review, download };
};
