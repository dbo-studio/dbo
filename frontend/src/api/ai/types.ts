import type { AiChatMode, AiMessageType } from '@/types';

export type AiContextOptsType = {
  query?: string;
  selectedQuery?: string;
  database?: string;
  schema?: string;
  tables?: string[];
  views?: string[];
  queryResultSummary?: string;
  objectDefinition?: string;
};

export type AiChatRequest = {
  connectionId: number;
  providerId?: number;
  chatId?: number;
  model?: string;
  message: string;
  mode?: AiChatMode;
  /** Answers the last question again instead of asking it as a new one. */
  regenerate?: boolean;
  contextOpts?: AiContextOptsType;
};
export type AiChatResponse = {
  chatId: number;
  title: string;
  messages: AiMessageType[];
};

export type AICompleteRequest = {
  connectionId: number;
  contextOpts: AiCompleteContextOptsType;
};

export type AiCompleteContextOptsType = {
  database?: string;
  schema?: string;
  prompt: string;
  suffix?: string;
};

export type AICompleteResponse = { completion: string };

export type AiUsageSummary = {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  requests: number;
  avgTokensPerRequest: number;
  cacheHitRate: number;
  estimatedCostUsd: number;
  peakDay: string;
  peakDayTokens: number;
  deltaPercent?: number;
  hasEstimated: boolean;
};

export type AiUsageDailyPoint = {
  date: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  requests: number;
  costUsd: number;
};

export type AiUsageBreakdownItem = {
  key: string;
  providerType?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  requests: number;
  costUsd: number;
  sharePercent: number;
};

export type AiUsageEffortItem = {
  effort: string;
  totalTokens: number;
  reasoningTokens: number;
  requests: number;
  avgTokensPerRequest: number;
};

export type AiUsageRecentItem = {
  id: number;
  providerType: string;
  model: string;
  effort: string;
  kind: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number;
  durationMs: number;
  estimated: boolean;
  createdAt: string;
};

export type AiUsageResponse = {
  days: number;
  summary: AiUsageSummary;
  daily: AiUsageDailyPoint[];
  byProvider: AiUsageBreakdownItem[];
  byModel: AiUsageBreakdownItem[];
  byEffort: AiUsageEffortItem[];
  recent: AiUsageRecentItem[];
};
