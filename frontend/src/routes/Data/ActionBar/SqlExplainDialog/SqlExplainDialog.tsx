import Modal from '@/components/base/Modal/Modal';
import QueryPlanPanel from '@/components/common/QueryPlan/QueryPlanPanel';
import type { PlanState } from '@/components/common/QueryPlan/hooks/useQueryPlan';
import locales from '@/locales';
import { Box, Button } from '@mui/material';
import type { JSX } from 'react';

type SqlExplainDialogProps = { state: PlanState; onAnalyze: () => void; onClose: () => void };

export default function SqlExplainDialog({ state, onAnalyze, onClose }: SqlExplainDialogProps): JSX.Element {
  return (
    <Modal
      open
      onClose={onClose}
      title={locales.plan_title}
      size='xl'
      footer={<Button onClick={onClose}>{locales.close}</Button>}
    >
      <Box sx={{ height: 480 }} data-testid='sql-explain'>
        <QueryPlanPanel state={state} onAnalyze={onAnalyze} onLeave={onClose} />
      </Box>
    </Modal>
  );
}
