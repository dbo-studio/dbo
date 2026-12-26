import { api } from '@/core/api';
import { normalizeAiChatRequest } from './normalizeAiChatRequest';
import type { AICompleteRequest, AICompleteResponse, AiChatRequest, AiChatResponse, AiUsageResponse } from './types';

const endpoint = {
  chat: (): string => '/ai/chat',
  complete: (): string => '/ai/complete',
  usage: (days: number): string => `/ai/usage?days=${days}`,
  clearUsage: (): string => '/ai/usage'
};

export const chat = async (data: AiChatRequest, signal?: AbortSignal): Promise<AiChatResponse> => {
  return (await api.post<{ data: AiChatResponse }>(endpoint.chat(), normalizeAiChatRequest(data), { signal })).data
    .data;
};

export const complete = async (data: AICompleteRequest, signal?: AbortSignal): Promise<AICompleteResponse> => {
  return (await api.post<{ data: AICompleteResponse }>(endpoint.complete(), data, { signal })).data.data;
};

export const getUsage = async (days: number): Promise<AiUsageResponse> => {
  return (await api.get<{ data: AiUsageResponse }>(endpoint.usage(days))).data.data;
};

export const clearUsage = async (): Promise<void> => {
  await api.delete(endpoint.clearUsage());
};
