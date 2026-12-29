import type { CliResult, CliRunRequest } from '@/api/cli/types';
import { api } from '@/core/api';

/** Runs one terminal line. `signal` aborts the request, which cancels the statement server-side. */
export const run = async (req: CliRunRequest, signal?: AbortSignal): Promise<CliResult> =>
  (await api.post<{ data: CliResult }>('/cli/run', req, { signal, silent: true })).data.data;

/** Stops the running statement on the server; aborting the request alone does not. */
export const cancel = async (): Promise<void> => {
  await api.post('/cli/cancel', {}, { silent: true });
};
