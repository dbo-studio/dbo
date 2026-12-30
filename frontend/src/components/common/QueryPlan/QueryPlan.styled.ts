import { Box, styled } from '@mui/material';

export const QueryPlanStyled = styled(Box)({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  height: '100%',
  minHeight: 0,
  overflow: 'hidden'
});

export const PlanBodyStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'stacked' })<{ stacked: boolean }>(
  ({ stacked }) => ({
    display: 'flex',
    flexDirection: stacked ? 'column' : 'row',
    flex: 1,
    minHeight: 0,
    overflow: stacked ? 'auto' : 'hidden'
  })
);

export const PlanMainStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'stacked' })<{ stacked: boolean }>(
  ({ stacked }) => ({
    position: 'relative',
    // Stacked, the advice below scrolls away instead of taking all the room.
    flex: stacked ? '1 0 260px' : 1,
    minWidth: 0,
    minHeight: 0,
    display: 'flex'
  })
);

/** The part of all the work that a step does. */
export const ShareBarStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'share' })<{ share: number }>(
  ({ theme, share }) => ({
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: theme.palette.action.hover,
    '&::after': {
      content: '""',
      display: 'block',
      height: '100%',
      width: `${share * 100}%`,
      minWidth: share > 0 ? 2 : 0,
      borderRadius: 2,
      backgroundColor: theme.palette.primary.main
    }
  })
);
