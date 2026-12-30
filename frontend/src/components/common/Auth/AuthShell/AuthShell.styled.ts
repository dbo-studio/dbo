import { Box, Button, styled } from '@mui/material';

export const AuthShellRootStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  width: '100vw',
  minHeight: '100vh',
  padding: theme.spacing(3),
  backgroundColor: theme.palette.background.default
}));

export const AuthShellPanelStyled = styled(Box)({
  width: '100%',
  maxWidth: 320
});

export const AuthShellBrandStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(1),
  marginBottom: theme.spacing(3)
}));

export const AuthShellLogoStyled = styled('img')({
  width: 28,
  height: 28,
  display: 'block',
  userSelect: 'none',
  pointerEvents: 'none'
});

export const AuthShellFormStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2)
})) as typeof Box;

export const AuthShellSubmitStyled = styled(Button)(({ theme }) => ({
  marginTop: theme.spacing(0.5),
  minHeight: 32
})) as typeof Button;
