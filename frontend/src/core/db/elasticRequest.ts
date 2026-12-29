import api from '@/api';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';

export type ElasticMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** One answer of the console. `body` is the cluster's own text; `error` is set for an error status. */
export type ElasticConsoleResponse = {
  method: string;
  path: string;
  status: number;
  tookMs: number;
  body: string;
  error?: string;
};

/** The cluster's refusal, with its own reason as the message. */
export class ElasticError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export const elasticIndexPath = (name: string): string => encodeURIComponent(name);

/**
 * Sends one request through the console endpoint, so a page and the console share permission checks and Safe Mode.
 * Resolves to undefined when the user declines a Safe Mode prompt.
 */
export async function elasticRequest<T>(
  connectionId: number,
  method: ElasticMethod,
  path: string,
  body?: unknown,
  /** The page already asked the user; Safe Mode's own prompt is not repeated. */
  confirmed = false
): Promise<T | undefined> {
  const input = `${method} ${path}${body === undefined ? '' : `\n${JSON.stringify(body)}`}`;
  const output = await withSafeModeRetry(
    (retry) =>
      api.nosql.runCommand({ connectionId, input, confirmed: confirmed || !!retry }) as Promise<
        ElasticConsoleResponse[]
      >,
    connectionId
  );
  if (!output) return undefined;

  const res = output[0];
  if (res.error) throw new ElasticError(res.error, res.status);
  return JSON.parse(res.body || '{}') as T;
}

/** For reads, which Safe Mode never stops. */
export async function elasticGet<T>(connectionId: number, path: string): Promise<T> {
  return (await elasticRequest<T>(connectionId, 'GET', path)) as T;
}

/** What to show for a failed request: the cluster's reason, or nothing when the API layer already showed it. */
export const elasticErrorText = (error: unknown): string | undefined =>
  error instanceof ElasticError ? error.message : undefined;
