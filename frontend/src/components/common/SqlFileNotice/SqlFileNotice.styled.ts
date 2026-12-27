import { Alert, styled } from '@mui/material';

export const SqlFileNoticeStyled = styled(Alert)(({ theme }) => ({
  flexShrink: 0,
  alignItems: 'center',
  borderRadius: 0,
  padding: theme.spacing(0, 1),
  '& .MuiAlert-action': { alignItems: 'center', padding: 0, marginRight: 0, whiteSpace: 'nowrap' }
}));
