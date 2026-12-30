import { variables } from '@/core/theme/variables';
import { Box, styled } from '@mui/material';
import { STEP_HEIGHT, STEP_WIDTH } from '../helpers/planLayout';

export const PlanStepStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'active' && prop !== 'flagged' })<{
  active: boolean;
  flagged: boolean;
}>(({ theme, active, flagged }) => ({
  width: STEP_WIDTH,
  height: STEP_HEIGHT,
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  padding: theme.spacing(1),
  borderRadius: variables.radius.medium,
  border: `1px solid ${active ? theme.palette.primary.main : flagged ? theme.palette.warning.main : theme.palette.divider}`,
  boxShadow: active ? `0 0 0 1px ${theme.palette.primary.main}` : 'none',
  backgroundColor: theme.palette.background.paper,
  cursor: 'pointer',
  '& .react-flow__handle': { opacity: 0, pointerEvents: 'none' }
}));

export const PlanStepRowStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(0.5),
  minWidth: 0
}));
