import { Box, styled } from '@mui/material';

export const PlanTableStyled = styled(Box)(({ theme }) => ({
  flex: 1,
  overflow: 'auto',
  '& table': { width: '100%', borderCollapse: 'collapse' },
  '& th, & td': {
    padding: theme.spacing(0.5, 1),
    textAlign: 'right',
    whiteSpace: 'nowrap',
    borderBottom: `1px solid ${theme.palette.divider}`,
    ...theme.typography.caption
  },
  '& th': {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    color: theme.palette.text.secondary,
    backgroundColor: theme.palette.background.paper
  },
  '& th:first-of-type, & td:first-of-type': { textAlign: 'left', width: '100%' },
  '& tbody tr': { cursor: 'pointer' },
  '& tbody tr:hover': { backgroundColor: theme.palette.action.hover },
  '& tbody tr[aria-selected="true"]': { backgroundColor: theme.palette.action.selected }
}));

export const StepNameStyled = styled('button')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(0.5),
  border: 0,
  padding: 0,
  background: 'none',
  color: 'inherit',
  font: 'inherit',
  cursor: 'pointer'
}));
