import api from '@/api';
import type { RunRawQueryRequestType } from '@/api/query/types';
import { withSafeModeRetry } from '@/core/utils/safeModeGate';
import locales from '@/locales';
import type { QueryPlan } from '@/types';
import { isAxiosError } from 'axios';
import { useEffect, useRef, useState } from 'react';

type Request = Pick<RunRawQueryRequestType, 'connectionId' | 'query' | 'database' | 'schema'>;

export type PlanState = {
  request: Request;
  loading: boolean;
  /** Stays while the same statement is measured. */
  plan?: QueryPlan;
  error?: string;
};

type UseQueryPlanReturn = {
  state?: PlanState;
  explain: (request: Request) => Promise<void>;
  /** Runs the query to measure the shown plan. */
  analyze: () => Promise<void>;
  close: () => void;
};

const messageOf = (error: unknown): string => {
  const message = isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
  return message ?? locales.action_failed;
};

/** The plans that are open, one for each `owner` (an editor tab, a dialog). */
export function useQueryPlan(owner: string): UseQueryPlanReturn {
  const [plans, setPlans] = useState<Record<string, PlanState | undefined>>({});
  const requestsRef = useRef<Record<string, AbortController>>({});
  const state = plans[owner];

  useEffect(() => {
    const requests = requestsRef.current;
    return () => Object.values(requests).forEach((request) => request.abort());
  }, []);

  const load = async (request: Request, analyze: boolean, shown?: QueryPlan): Promise<void> => {
    requestsRef.current[owner]?.abort();
    const controller = new AbortController();
    requestsRef.current[owner] = controller;
    const show = (next: Partial<PlanState>): void => {
      if (controller.signal.aborted) return;
      setPlans((all) => ({ ...all, [owner]: { request, loading: false, plan: shown, ...next } }));
    };

    show({ loading: true });
    try {
      const plan = await withSafeModeRetry(
        (confirmed) => api.query.explainQuery({ ...request, analyze, confirmed }, controller.signal),
        request.connectionId
      );
      if (plan) show(plan.error ? { error: plan.error } : { plan });
      // Not confirmed: back to the plan that was there, or to none.
      else if (shown) show({});
      else if (!controller.signal.aborted) close();
    } catch (error) {
      show({ error: messageOf(error) });
    }
  };

  const close = (): void => {
    requestsRef.current[owner]?.abort();
    setPlans((all) => ({ ...all, [owner]: undefined }));
  };

  return {
    state,
    explain: (request) => load(request, false),
    analyze: async () => {
      if (state?.plan) await load(state.request, true, state.plan);
    },
    close
  };
}
