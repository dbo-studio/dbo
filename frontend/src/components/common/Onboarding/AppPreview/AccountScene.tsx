import type { JSX } from 'react';
import {
  AccountSceneStyled,
  BrowserBarStyled,
  BrowserFieldStyled,
  BrowserStyled,
  LinkStyled,
  LogoStyled
} from './AppPreview.styled';

/** Account: sign in on the website, and the app picks it up. */
export default function AccountScene({ active }: { active: boolean }): JSX.Element {
  return (
    <AccountSceneStyled>
      <BrowserStyled>
        <BrowserBarStyled>dbo-studio.com</BrowserBarStyled>
        {['Email', 'Google', 'GitHub'].map((name) => (
          <BrowserFieldStyled key={name}>{name}</BrowserFieldStyled>
        ))}
      </BrowserStyled>
      <LinkStyled moving={active} />
      <LogoStyled src='/app-icon/logo.svg' alt='' />
    </AccountSceneStyled>
  );
}
