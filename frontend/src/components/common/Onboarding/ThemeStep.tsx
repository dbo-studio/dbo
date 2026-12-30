import { SettingRow } from '@/components/common/Settings/SettingRow/SettingRow';
import ThemeModeSwitch from '@/components/common/ThemeModeSwitch/ThemeModeSwitch';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { revealTheme } from '@/core/theme/revealTheme';
import { getAllThemes } from '@/core/theme/themeRegistry';
import { Box, Typography } from '@mui/material';
import type { JSX } from 'react';
import { PaletteChipStyled, PaletteListStyled, PaletteSwatchStyled } from './Onboarding.styled';
import { swatchOf } from './themePaletteSwatch';

/** Light or dark, then a palette. The whole app, this dialog included, follows at once. */
export default function ThemeStep(): JSX.Element {
  const theme = useSettingStore((state) => state.theme);
  const updateTheme = useSettingStore((state) => state.updateTheme);
  const isDark = theme.isDark === true;

  return (
    <Box data-testid='onboarding-theme'>
      <SettingRow label={locales.dark_mode} control={<ThemeModeSwitch />} />
      <Typography variant='subtitle2' color='textTitle' sx={{ pt: 1.5, pb: 1 }}>
        {locales.onboarding_theme_palette}
      </Typography>
      <PaletteListStyled>
        {getAllThemes().map((item) => {
          const selected = theme.themeName === item.id;
          const swatch = swatchOf(item.id, isDark);

          return (
            <PaletteChipStyled
              key={item.id}
              selected={selected}
              aria-pressed={selected}
              onClick={(event): void => revealTheme(event.currentTarget, () => updateTheme({ themeName: item.id }))}
              data-testid={`onboarding-palette-${item.id}`}
            >
              <PaletteSwatchStyled>
                <span style={{ backgroundColor: swatch.surface }} />
                <span style={{ backgroundColor: swatch.primary }} />
                <span style={{ backgroundColor: swatch.secondary }} />
              </PaletteSwatchStyled>
              <Typography variant='caption'>{item.name}</Typography>
            </PaletteChipStyled>
          );
        })}
      </PaletteListStyled>
    </Box>
  );
}
