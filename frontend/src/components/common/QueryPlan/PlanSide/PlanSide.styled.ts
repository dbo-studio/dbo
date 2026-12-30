import { Box, styled } from '@mui/material';

export const PlanSideStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'stacked' })<{ stacked: boolean }>(
  ({ theme, stacked }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(2),
    width: stacked ? '100%' : 320,
    flexShrink: 0,
    boxSizing: 'border-box',
    padding: theme.spacing(1.5),
    overflowY: stacked ? 'visible' : 'auto',
    [stacked ? 'borderTop' : 'borderLeft']: `1px solid ${theme.palette.divider}`
  })
);

export const PlanTipStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(0.5),
  padding: theme.spacing(1, 0),
  borderTop: `1px solid ${theme.palette.divider}`
}));

export const PlanFactsStyled = styled('dl')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'minmax(96px, auto) 1fr',
  gap: theme.spacing(0.5, 1.5),
  margin: 0,
  ...theme.typography.caption,
  '& dt': { color: theme.palette.text.secondary },
  '& dd': { margin: 0, overflowWrap: 'anywhere' }
}));
