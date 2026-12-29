import locales from '@/locales';
import type { AiProviderType, AiReasoningEffort } from '@/types';

export const EFFORT_LEVELS: ReadonlyArray<AiReasoningEffort> = ['', 'low', 'medium', 'high', 'xhigh'];

/** Hermes has no CLI effort flag; every other API provider and local agent supports effort. */
export function supportsReasoningEffort(type: AiProviderType['type'] | undefined): boolean {
  return type !== undefined && type !== 'hermes';
}

export function effortLabel(effort: string | undefined): string {
  switch (effort) {
    case 'low':
      return locales.ai_effort_low;
    case 'medium':
      return locales.ai_effort_medium;
    case 'high':
      return locales.ai_effort_high;
    case 'xhigh':
      return locales.ai_effort_xhigh;
    default:
      return locales.ai_effort_default;
  }
}
