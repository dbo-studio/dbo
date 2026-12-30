import { Box, Stack, styled } from '@mui/material';

export const NoProviderColumnStyled = styled(Stack)(({ theme }) => ({
  width: '100%',
  maxWidth: 320,
  gap: theme.spacing(2)
}));

export const ProviderListStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(0.75, 2)
}));

export const ProviderNameStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(0.75)
}));
