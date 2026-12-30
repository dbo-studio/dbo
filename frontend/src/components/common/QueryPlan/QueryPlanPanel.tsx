import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import QueryError from '@/components/common/QueryError/QueryError';
import { useAiBridge } from '@/hooks/useAiBridge';
import locales from '@/locales';
import { useTabStore } from '@/store/tabStore/tab.store';
import { Box, CircularProgress, IconButton, Tooltip } from '@mui/material';
import { lazy, Suspense, type JSX } from 'react';
import type { PlanState } from './hooks/useQueryPlan';

const QueryPlan = lazy(() => import('./QueryPlan'));

type QueryPlanPanelProps = {
  state: PlanState;
  onAnalyze: () => void;
  /** Left out where the surroundings already close it. */
  onClose?: () => void;
  /** Called before the advice or the assistant takes the user elsewhere. */
  onLeave?: () => void;
};

/** An open plan: on its way, refused, or shown. */
export default function QueryPlanPanel({ state, onAnalyze, onClose, onLeave }: QueryPlanPanelProps): JSX.Element {
  const { prefillChat } = useAiBridge();
  const addEditorTab = useTabStore((store) => store.addEditorTab);
  const waiting = (
    <Box sx={{ display: 'flex', flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' }}>
      <CircularProgress aria-label={locales.plan_loading} />
    </Box>
  );

  if (state.error) {
    return (
      <Box sx={{ position: 'relative', flex: 1, height: '100%', minHeight: 0 }}>
        <QueryError message={state.error} />
        {onClose && (
          <Tooltip title={locales.close}>
            <IconButton
              aria-label={locales.close}
              data-testid='plan-close'
              onClick={onClose}
              sx={{ position: 'absolute', bottom: 8, right: 8 }}
            >
              <CustomIcon type='close' />
            </IconButton>
          </Tooltip>
        )}
      </Box>
    );
  }
  if (!state.plan) return waiting;

  return (
    <Suspense fallback={waiting}>
      <QueryPlan
        plan={state.plan}
        loading={state.loading}
        onAnalyze={onAnalyze}
        onClose={onClose}
        onAskAi={(message): void => {
          onLeave?.();
          prefillChat(message, false, { selectedQuery: state.request.query });
        }}
        onOpenSql={(sql): void => {
          onLeave?.();
          addEditorTab(sql, { forceNew: true });
        }}
      />
    </Suspense>
  );
}
