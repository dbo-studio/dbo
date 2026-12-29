import { elasticErrorText, elasticGet, elasticRequest, type ElasticMethod } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { toast } from 'sonner';

/** A read of one cluster API, cached by its path. */
export function useElasticGet<T>(
  connectionId: number,
  path: string,
  { refetchInterval = false, enabled = true }: { refetchInterval?: number | false; enabled?: boolean } = {}
): UseQueryResult<T> {
  return useQuery({
    queryKey: ['elastic', connectionId, path],
    queryFn: () => elasticGet<T>(connectionId, path),
    refetchInterval,
    enabled,
    retry: false
  });
}

export type ElasticRun = <T = unknown>(
  method: ElasticMethod,
  path: string,
  body?: unknown,
  /** Set after the page asked the user itself. */
  confirmed?: boolean
) => Promise<T | undefined>;

/**
 * Sends a change, shows the outcome and refreshes every page of the connection's cluster. Resolves to undefined when
 * the change was refused or declined.
 */
export function useElasticRun(connectionId: number, successMessage = locales.action_executed_successfully): ElasticRun {
  const qc = useQueryClient();

  return async <T>(method: ElasticMethod, path: string, body?: unknown, confirmed?: boolean) => {
    try {
      const result = await elasticRequest<T>(connectionId, method, path, body, confirmed);
      if (result === undefined) return undefined;
      toast.success(successMessage);
      await qc.invalidateQueries({ queryKey: ['elastic', connectionId] });
      return result;
    } catch (error) {
      toast.error(elasticErrorText(error) ?? locales.action_failed);
      return undefined;
    }
  };
}

/** Pretty text of a JSON value, for an editor. */
export const jsonText = (value: unknown): string => JSON.stringify(value, null, 2);

/** Reads an editor's JSON object; shows a message and gives undefined when it is not one. */
export function readJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text.trim() || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    /* reported below */
  }
  toast.error(locales.es_invalid_json);
  return undefined;
}
