import locales from '@/locales';
import { Typography } from '@mui/material';
import type { JSX, ReactNode } from 'react';
import {
  AuthShellBrandStyled,
  AuthShellFormStyled,
  AuthShellLogoStyled,
  AuthShellPanelStyled,
  AuthShellRootStyled
} from './AuthShell.styled';

const LOGO_SRC = '/app-icon/icon-512.png';

export type AuthShellProps = {
  title: string;
  subtitle: string;
  children: ReactNode;
};

export default function AuthShell({ title, subtitle, children }: AuthShellProps): JSX.Element {
  return (
    <AuthShellRootStyled>
      <AuthShellPanelStyled>
        <AuthShellBrandStyled>
          <AuthShellLogoStyled src={LOGO_SRC} alt='' />
          <Typography component='p' variant='body2' color='textTitle' sx={{ fontWeight: 600 }}>
            {locales.auth_product_name}
          </Typography>
        </AuthShellBrandStyled>
        <Typography component='h1' variant='h6' color='textTitle'>
          {title}
        </Typography>
        <Typography variant='body2' color='text.secondary' sx={{ mt: 0.5, mb: 2.5 }}>
          {subtitle}
        </Typography>
        <AuthShellFormStyled>{children}</AuthShellFormStyled>
      </AuthShellPanelStyled>
    </AuthShellRootStyled>
  );
}
