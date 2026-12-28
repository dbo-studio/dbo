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
