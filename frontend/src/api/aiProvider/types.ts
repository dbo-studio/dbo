import type { AiReasoningEffort } from '@/types';

export type UpdateProviderRequestType = {
  apiKey?: string;
  url?: string;
  isActive?: boolean;
  model?: string;
  completionModel?: string;
  reasoningEffort?: AiReasoningEffort;
  timeout?: number;
  models?: string[];
};

export type ProviderModelsRequestType = {
  url?: string;
  apiKey?: string;
  timeout?: number;
};

export type ProviderModelsResponseType = {
  models: string[];
  error?: string;
};
