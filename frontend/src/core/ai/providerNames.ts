import type { AiProviderType } from '@/types';

export const PROVIDER_NAMES: Record<AiProviderType['type'], string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  ollama: 'Ollama',
  claude_code: 'Claude Code',
  codex: 'Codex',
  grok_build: 'Grok Build',
  pi: 'pi',
  opencode: 'opencode',
  hermes: 'Hermes'
};

const LOCAL_AGENTS: ReadonlyArray<AiProviderType['type']> = [
  'claude_code',
  'codex',
  'grok_build',
  'pi',
  'opencode',
  'hermes'
];

export function isLocalAgent(type: AiProviderType['type'] | undefined): boolean {
  return type !== undefined && LOCAL_AGENTS.includes(type);
}
