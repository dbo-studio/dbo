import api from '@/api';
import { AiChatRequest, AiContextOptsType } from '@/api/ai/types';
import { getAiStatus } from '@/core/ai/aiStatus';
import { TabMode } from '@/core/enums';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { AiChatType, AiMessageType, AutoCompleteType } from '@/types';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { agentItemToMessage, isTraceMessage } from '../utils/agentTrace';
import { contextScope } from '../utils/contextScope';
import { openChat, rememberChat, reopenLastChat } from '../utils/openChat';
import { resolveAiChatMode } from './useAiChatMode';
import { useAiStream } from './useAiStream';

type useAiChatReturnType = {
  autocomplete: AutoCompleteType | undefined;
  chatPending: boolean;
  handleCancel: () => void;
  /** Stops every chat's turn, e.g. when the connection changes. */
  handleCancelAll: () => void;
  handleCreateChat: () => Promise<void>;
  handleLoadMore: () => Promise<void>;
  handleSend: (messageOverride?: string) => Promise<void>;
  handleRetry: () => Promise<void>;
  handleChatChange: (chat: AiChatType) => Promise<void>;
  handleChatDelete: (chat: AiChatType) => Promise<void>;
  handleChatRename: (chat: AiChatType, title: string) => Promise<void>;
  handleRegenerate: () => Promise<void>;
  handleCompare: (providerId: number, model: string) => Promise<void>;
  handleFeedback: (rating: 'up' | 'down', comment: string) => Promise<void>;
};

/** Per-turn provider/model override used to compare answers; always runs in Ask mode so it cannot write. */
type ModelOverride = { providerId: number; model: string };

/** `regenerate` answers the last question again; the server stores it again only if it never got it. */
type TurnOptions = { override?: ModelOverride; regenerate?: boolean };

const buildContextOpts = (): AiContextOptsType => {
  const selectedTab = useTabStore.getState().selectedTab();
  const context = useAiStore.getState().context;

  const contextOpts: AiContextOptsType = {
    ...contextScope(context, useConnectionStore.getState().currentConnection()),
    tables: context.tables,
    views: context.views
  };

  if (context.selectedQuery) {
    contextOpts.selectedQuery = context.selectedQuery;
    contextOpts.query = context.selectedQuery;
  } else if (selectedTab?.mode === TabMode.Query && context.querySnippet !== '') {
    contextOpts.query = useTabStore.getState().getQuery(selectedTab?.id);
  }

  if (context.querySnippet) {
    contextOpts.query = context.querySnippet;
  }

  if (context.queryResultSummary) {
    contextOpts.queryResultSummary = context.queryResultSummary;
  }

  if (context.objectDefinition) {
    contextOpts.objectDefinition = context.objectDefinition;
  }

  return contextOpts;
};

/** @param active autocomplete for the composer is only fetched while an AI surface is visible. */
export const useAiChat = (active = true): useAiChatReturnType => {
  const [isFallbackPending, setIsFallbackPending] = useState(false);
  const fallbackAbortRef = useRef<AbortController | null>(null);
  const fallbackGenerationRef = useRef(0);

  const connectionId = useConnectionStore((state) => state.currentConnectionId);

  const updateChats = useAiStore((state) => state.updateChats);
  const updateCurrentChat = useAiStore((state) => state.updateCurrentChat);
  const addChat = useAiStore((state) => state.addChat);
  const addMessage = useAiStore((state) => state.addMessage);
  const patchChat = useAiStore((state) => state.patchChat);
  const updateContext = useAiStore((state) => state.updateContext);
  const resetStreaming = useAiStore((state) => state.resetStreaming);

  const { isStreaming, sendStream, cancelStream, cancelAllStreams } = useAiStream();

  // Tables and views belong to one database and schema, so the list follows the context's.
  const contextDatabase = useAiStore((state) => state.context.database);
  const contextSchema = useAiStore((state) => state.context.schema);

  // After a reload the panel shows the chat the user had open, as it does before one.
  useEffect(() => {
    if (active && connectionId) void reopenLastChat(connectionId);
  }, [active, connectionId]);

  const { data: autocomplete } = useQuery({
    queryKey: ['ai_autocomplete', connectionId, contextDatabase, contextSchema],
    queryFn: async (): Promise<AutoCompleteType> =>
      api.query.autoComplete({
        connectionId: Number(connectionId),
        database: contextDatabase,
        schema: contextSchema
      }),
    placeholderData: keepPreviousData,
    enabled: !!connectionId && active
  });

  const { mutateAsync: createChatMutation } = useMutation({
    mutationFn: api.aiChat.createChat
  });

  const chatPending = isStreaming || isFallbackPending;

  const handleCreateChat = async (): Promise<void> => {
    try {
      const chat = await createChatMutation({
        connectionId: Number(connectionId ?? 0),
        title: locales.new_chat
      });

      addChat(chat);
      await handleChatChange(chat);
    } catch {
      /* ignored */
    }
  };

  const handleChatChange = useCallback(async (chat: AiChatType) => {
    const currentChat = useAiStore.getState().currentChat;
    if (chat.id === currentChat?.id) return;

    await openChat(chat);
  }, []);

  const handleLoadMore = useCallback(async (): Promise<void> => {
    const currentChat = useAiStore.getState().currentChat;
    const beforeId = currentChat?.messages[0]?.id;
    if (!currentChat || !beforeId) return;

    const older = await api.aiChat.getChatDetail({ id: currentChat.id, beforeId, count: 10 });

    // The chat may have gained messages, or these older ones from a second click, while this one loaded.
    const latest = useAiStore.getState().chats.find((chat) => chat.id === currentChat.id);
    if (latest?.messages[0]?.id !== beforeId) return;
    patchChat({ ...latest, messages: [...older.messages, ...latest.messages], hasMore: older.hasMore });
  }, [patchChat]);

  const handleCancelAll = useCallback(() => {
    cancelAllStreams();
    fallbackAbortRef.current?.abort();
    fallbackAbortRef.current = null;
    fallbackGenerationRef.current += 1;
    setIsFallbackPending(false);
  }, [cancelAllStreams]);

  const handleCancel = useCallback(() => {
    const chatId = useAiStore.getState().currentChat?.id;
    if (chatId === undefined) return;

    cancelStream(chatId);
    fallbackAbortRef.current?.abort();
    fallbackAbortRef.current = null;
    fallbackGenerationRef.current += 1;
    setIsFallbackPending(false);
  }, [cancelStream]);

  const executeChat = useCallback(
    async (message: string, currentChat: AiChatType, options: TurnOptions = {}): Promise<void> => {
      const { override, regenerate } = options;
      const contextOpts = buildContextOpts();
      const request: AiChatRequest = {
        connectionId: Number(connectionId),
        chatId: Number(currentChat.id),
        message,
        mode: override ? 'ask' : resolveAiChatMode(),
        ...override,
        regenerate,
        contextOpts
      };

      // Stopped or failed turns keep their cards: running tools become
      // "cancelled" and pending diagram proposals stay reviewable.
      const partial = { text: '' };
      const partialMessages = (): AiMessageType[] => {
        const messages = (useAiStore.getState().sessions[currentChat.id]?.agentItems ?? []).map(agentItemToMessage);
        if (partial.text.trim()) {
          messages.push({
            role: 'assistant',
            type: 'explanation',
            language: 'text',
            content: partial.text.trim(),
            createdAt: new Date().toISOString()
          });
        }
        return messages;
      };
      const keepPartialTurn = (): void => {
        const messages = partialMessages();
        if (messages.length > 0) {
          const loaded = useAiStore.getState().chats.find((chat) => chat.id === currentChat.id);
          addMessage(loaded?.messages ? loaded : currentChat, messages);
        }
        useAiStore.getState().clearAgentItems(currentChat.id);
      };

      const thinkingSnapshot = {
        content: '',
        durationMs: 0
      };

      try {
        await runTurn();
      } finally {
        // Only now is the answer stored, so a queued message can follow without overwriting it.
        useAiStore.getState().markSettled(currentChat.id);
      }

      async function runTurn(): Promise<void> {
        try {
          const doneEvent = await sendStream(request, partial);

          if (doneEvent?.type === 'done') {
            const streaming = useAiStore.getState().sessions[currentChat.id].streaming;
            if (streaming.thinkingContent) {
              thinkingSnapshot.content = streaming.thinkingContent;
              thinkingSnapshot.durationMs = streaming.thinkingDurationMs ?? 0;
            }

            const messagesWithThinking = doneEvent.messages.map((msg, index) => {
              if (index === 0 && msg.role === 'assistant' && thinkingSnapshot.content) {
                return {
                  ...msg,
                  isNew: true,
                  thinking: thinkingSnapshot
                };
              }
              return { ...msg, isNew: true };
            });

            const updatedChat = addMessage(currentChat, messagesWithThinking);
            if (doneEvent.title !== currentChat.title) {
              patchChat({ ...updatedChat, title: doneEvent.title });
            }
            useAiStore.getState().clearAgentItems(currentChat.id);
            resetStreaming(currentChat.id);
            if (useAiStore.getState().currentChat?.id !== currentChat.id) {
              useAiStore.getState().markUnseen(currentChat.id, true);
            }
            return;
          }

          if (useAiStore.getState().sessions[currentChat.id].streaming.error) {
            keepPartialTurn();
            return;
          }
        } catch (error) {
          // User cancel must not start the HTTP fallback (that re-shows the cancel button).
          if (error instanceof Error && error.name === 'AbortError') {
            keepPartialTurn();
            return;
          }
          // A turn that already ran tools or answered must not be replayed by the tool-less fallback.
          if (partialMessages().length > 0) {
            keepPartialTurn();
            return;
          }
        }

        const generation = fallbackGenerationRef.current;
        fallbackAbortRef.current?.abort();
        const controller = new AbortController();
        fallbackAbortRef.current = controller;

        try {
          setIsFallbackPending(true);
          const chat = await api.ai.chat({ ...request, regenerate: true }, controller.signal);
          if (generation !== fallbackGenerationRef.current) {
            return;
          }

          const updatedChat = addMessage(
            currentChat,
            chat.messages.map((m) => ({ ...m, isNew: true }))
          );
          if (chat.title !== currentChat.title) {
            patchChat({ ...updatedChat, title: chat.title });
          }
          resetStreaming(currentChat.id);
        } catch (error) {
          if (generation !== fallbackGenerationRef.current) {
            return;
          }

          if (error instanceof DOMException && error.name === 'AbortError') {
            return;
          }

          const message = error instanceof Error ? error.message : 'Request failed';
          useAiStore.getState().updateStreaming(currentChat.id, { error: message });
        } finally {
          if (generation === fallbackGenerationRef.current) {
            fallbackAbortRef.current = null;
            setIsFallbackPending(false);
          }
        }
      }
    },
    [addMessage, connectionId, patchChat, resetStreaming, sendStream]
  );

  const handleSend = async (messageOverride?: string): Promise<void> => {
    let currentChat = useAiStore.getState().currentChat;
    const context = useAiStore.getState().context;
    const message = (messageOverride ?? context.input).trim();

    if (!message || chatPending || !getAiStatus(useAiStore.getState().providers).ready) return;
    useAiStore.getState().endMessageEdit();

    if (!currentChat) {
      await handleCreateChat();
      currentChat = useAiStore.getState().currentChat;
      if (!currentChat) return;
    }

    const oldChat = addMessage(currentChat, [
      {
        role: 'user',
        content: message,
        createdAt: new Date().toISOString(),
        language: 'text',
        type: 'explanation',
        isNew: true
      }
    ]);

    if (!messageOverride) {
      updateContext({ ...context, input: '' });
    }

    await executeChat(message, oldChat);
  };

  const handleRetry = async (): Promise<void> => {
    const currentChat = useAiStore.getState().currentChat;
    const lastRequest = useAiStore.getState().sessions[currentChat?.id ?? 0]?.streaming.lastRequest;
    if (!lastRequest || !currentChat) return;

    resetStreaming(currentChat.id);
    // A failed compare must retry on the model it was asked of, not the active one.
    const { providerId, model } = lastRequest;
    await executeChat(lastRequest.message, currentChat, {
      override: providerId && model ? { providerId, model } : undefined,
      regenerate: true
    });
  };

  const handleChatDelete = useCallback(
    async (chat: AiChatType) => {
      const chats = useAiStore.getState().chats;
      const currentChat = useAiStore.getState().currentChat;

      const newChats = chats.filter((c) => c.id !== chat.id);
      updateChats(newChats);

      if (currentChat?.id === chat.id && newChats.length > 0) {
        await handleChatChange(newChats[newChats.length - 1]);
      } else if (newChats.length === 0) {
        updateCurrentChat(undefined);
        rememberChat(useConnectionStore.getState().currentConnectionId, undefined);
      }
    },
    [handleChatChange, updateChats, updateCurrentChat]
  );

  const handleChatRename = useCallback(
    async (chat: AiChatType, title: string) => {
      await api.aiChat.updateChat(chat.id, { title });
      const state = useAiStore.getState();
      updateChats(state.chats.map((item) => (item.id === chat.id ? { ...item, title } : item)));
      if (state.currentChat?.id === chat.id) {
        updateCurrentChat({ ...state.currentChat, title });
      }
    },
    [updateChats, updateCurrentChat]
  );

  /** Re-runs the last user prompt (same mode resolution) and appends the new answer. */
  const handleRegenerate = async (): Promise<void> => {
    const currentChat = useAiStore.getState().currentChat;
    const lastUser = [...(currentChat?.messages ?? [])].reverse().find((message) => message.role === 'user');
    if (!currentChat || !lastUser || chatPending) return;

    resetStreaming(currentChat.id);
    await executeChat(lastUser.content, currentChat, { regenerate: true });
  };

  /** Re-runs the last user prompt on another model and appends its answer next to the first. */
  const handleCompare = async (providerId: number, model: string): Promise<void> => {
    const currentChat = useAiStore.getState().currentChat;
    const lastUser = [...(currentChat?.messages ?? [])].reverse().find((message) => message.role === 'user');
    if (!currentChat || !lastUser || chatPending) return;

    resetStreaming(currentChat.id);
    await executeChat(lastUser.content, currentChat, { override: { providerId, model }, regenerate: true });
  };

  /** Sends a rating of the newest answer to the DBO team and marks it as sent for this session only. */
  const handleFeedback = async (rating: 'up' | 'down', comment: string): Promise<void> => {
    const currentChat = useAiStore.getState().currentChat;
    if (!currentChat) return;

    const answers = currentChat.messages
      .map((message, position) => ({ message, position }))
      .filter(({ message }) => message.role === 'assistant' && !isTraceMessage(message));
    const index = answers[answers.length - 1]?.position ?? -1;
    if (index < 0) return;

    await api.aiChat.sendFeedback(currentChat.id, { rating, comment: comment.trim() || undefined });

    const messages = [...currentChat.messages];
    messages[index] = { ...messages[index], feedback: rating };
    updateCurrentChat({ ...currentChat, messages });
  };

  return {
    handleFeedback,
    handleChatRename,
    handleRegenerate,
    handleCompare,
    autocomplete,
    chatPending,
    handleCancel,
    handleCancelAll,
    handleChatChange,
    handleCreateChat,
    handleLoadMore,
    handleSend,
    handleRetry,
    handleChatDelete
  };
};
