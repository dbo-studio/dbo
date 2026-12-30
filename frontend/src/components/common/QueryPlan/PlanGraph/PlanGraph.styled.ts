import { Box, styled } from '@mui/material';

export const PlanGraphStyled = styled(Box)(({ theme }) => ({
  flex: 1,
  minHeight: 0,
  backgroundColor: theme.palette.background.default,
  '& .react-flow__controls': {
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    overflow: 'hidden',
    boxShadow: 'none'
  },
  '& .react-flow__controls-button': {
    backgroundColor: theme.palette.background.paper,
    borderBottom: `1px solid ${theme.palette.divider}`,
    '&:hover': { backgroundColor: theme.palette.action.hover },
    '& svg': { fill: theme.palette.text.secondary }
  }
}));
