import { variables } from '@/core/theme/variables';
import { Box, styled } from '@mui/material';

export const ShareModalPickerPanelStyled = styled(Box)(({ theme }) => ({
  border: `1px solid ${theme.palette.divider}`,
  borderRadius: variables.radius.medium,
  maxHeight: 240,
  overflowY: 'auto'
}));

// A label, so the whole row toggles its checkbox.
export const ShareModalPickerRowStyled = styled('label')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(1),
  padding: theme.spacing(0.75, 1.5),
  cursor: 'pointer',
  borderBottom: `1px solid ${theme.palette.divider}`,
  '&:last-child': {
    borderBottom: 'none'
  },
  '&:hover': {
    backgroundColor: theme.palette.action.hover
  }
}));
