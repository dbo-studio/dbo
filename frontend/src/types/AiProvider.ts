export type AiApiProviderKind = 'openai' | 'anthropic' | 'gemini' | 'ollama';

/** Coding agents installed on the computer; `url` holds the command that starts one. */
export type AiLocalAgentKind = 'claude_code' | 'codex' | 'grok_build' | 'pi' | 'opencode' | 'hermes';

export type AiReasoningEffort = '' | 'low' | 'medium' | 'high' | 'xhigh';

export type AiProviderType = {
  id: number;
  type: AiApiProviderKind | AiLocalAgentKind;
  apiKey?: string;
  url: string;
  models: string[];
  timeout?: number;
  isActive: boolean;
  model: string;
  completionModel?: string;
  reasoningEffort?: AiReasoningEffort;
  lastUsedAt: string;
  /** Set for a local agent: whether its command was found on this computer. */
  installed?: boolean;
};
