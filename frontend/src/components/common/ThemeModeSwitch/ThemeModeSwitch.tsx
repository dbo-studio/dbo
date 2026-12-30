import { revealTheme } from '@/core/theme/revealTheme';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import type { JSX, MouseEvent } from 'react';
import { ThemeModeSwitchStyled } from './ThemeModeSwitch.styled';

const RAYS = [0, 45, 90, 135, 180, 225, 270, 315];

/** Light and dark as one small sky: the sun crosses it, turns into a moon, and the app follows. */
export default function ThemeModeSwitch(): JSX.Element {
  const isDark = useSettingStore((state) => state.theme.isDark) === true;
  const updateTheme = useSettingStore((state) => state.updateTheme);

  const toggle = (event: MouseEvent<HTMLElement>): void =>
    revealTheme(event.currentTarget, () =>
      updateTheme({ isDark: !isDark, editorTheme: isDark ? 'github-light' : 'github-dark' })
    );

  return (
    <ThemeModeSwitchStyled
      role='switch'
      aria-checked={isDark}
      aria-label={locales.dark_mode}
      dark={isDark}
      onClick={toggle}
      data-testid='theme-mode-switch'
    >
      <svg viewBox='0 0 52 24' aria-hidden>
        <mask id='theme-moon'>
          <rect x='-12' y='-12' width='24' height='24' fill='white' />
          <circle className='shadow' r='6' fill='black' />
        </mask>
        <g className='stars'>
          <circle cx='11' cy='8' r='1' />
          <circle cx='18' cy='15' r='1.25' />
          <circle cx='23' cy='7' r='0.75' />
        </g>
        <path className='cloud' d='M31 16h11a3 3 0 0 0 .4-6 4.5 4.5 0 0 0-8.6-.6A3.4 3.4 0 0 0 31 16Z' />
        <g className='orb'>
          <g className='rays'>
            {RAYS.map((angle) => (
              <line key={angle} y1='-7' y2='-8.5' transform={`rotate(${angle})`} />
            ))}
          </g>
          <circle className='disc' r='5' mask='url(#theme-moon)' />
        </g>
      </svg>
    </ThemeModeSwitchStyled>
  );
}
