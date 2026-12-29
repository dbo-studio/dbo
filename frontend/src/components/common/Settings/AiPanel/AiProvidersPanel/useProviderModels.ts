import api from '@/api';
import locales from '@/locales';
import type { AiProviderType } from '@/types';
import { useCallback, useEffect, useRef, useState } from 'react';

type Draft = { url: string; apiKey: string; timeout?: number };
type Loaded = { providerId: number; models: string[]; result?: { ok: boolean; text: string } };

const DEBOUNCE_MS = 600;

/** The provider's model list, read with the values being edited. With autoload it is read again whenever they change. */
export function useProviderModels(provider: AiProviderType | undefined, draft: Draft, autoload: boolean) {
  const [loaded, setLoaded] = useState<Loaded | undefined>();
  const [loadingId, setLoadingId] = useState<number | undefined>();
  // Only the newest request may answer: an older one can finish after the user changed the key or provider.
  const latestRef = useRef(0);
  const { url, apiKey, timeout } = draft;
  const providerId = provider?.id;

  const load = useCallback(async (): Promise<void> => {
    if (providerId === undefined) return;
    const request = ++latestRef.current;
    setLoadingId(providerId);
    try {
      const response = await api.aiProvider.listProviderModels(providerId, { url: url.trim(), apiKey, timeout });
      if (request !== latestRef.current) return;
      setLoaded(
        response.error
          ? { providerId, models: [], result: { ok: false, text: response.error } }
          : {
              providerId,
              models: response.models,
              result: { ok: true, text: locales.ai_connection_ok.replace('{{count}}', String(response.models.length)) }
            }
      );
    } catch {
      if (request === latestRef.current) setLoaded(undefined);
    } finally {
      if (request === latestRef.current) setLoadingId(undefined);
    }
  }, [providerId, url, apiKey, timeout]);

  useEffect(() => {
    if (!autoload) return;
    const timer = window.setTimeout(() => void load(), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [autoload, load]);

  const current = loaded?.providerId === providerId ? loaded : undefined;
  return {
    models: current?.models ?? [],
    result: current?.result,
    loading: providerId !== undefined && loadingId === providerId,
    load
  };
}
