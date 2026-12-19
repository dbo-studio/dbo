import SelectInput from '@/components/base/SelectInput/SelectInput';
import { SelectInputOption } from '@/components/base/SelectInput/types';
import { getThemeOptions } from '@/core/theme/themeRegistry';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { Box, Divider, Typography, useMediaQuery } from '@mui/material';
import { type JSX, useEffect } from 'react';
import ThemeItem from './ThemeItem/ThemeItem';
import { ThemeSelectorStyled } from './Theme.styled';

export default function Theme(): JSX.Element {
  const theme = useSettingStore((state) => state.theme);
  const updateTheme = useSettingStore((state) => state.updateTheme);
  const prefersDarkMode = useMediaQuery('(prefers-color-scheme: dark)');

  useEffect(() => {
    if (theme.isDark === undefined && prefersDarkMode) {
      updateTheme({ isDark: prefersDarkMode });
    }
  }, [theme.isDark, prefersDarkMode, updateTheme]);

  const handleToggle = (isDark: boolean): void => {
    updateTheme({
      isDark,
      editorTheme: isDark ? 'github-dark' : 'github-light'
    });
  };

  return (
    <Box>
      <Box
        sx={{
          mb: 1
        }}
      >
        <Typography variant='body1'>{locales.application_theme}</Typography>
      </Box>
      <Divider />
      <ThemeSelectorStyled role='radiogroup' aria-label={locales.application_theme}>
        <ThemeItem selected={theme.isDark !== false} onClick={(): void => handleToggle(true)} isDark={true} />
        <ThemeItem selected={!theme.isDark} onClick={(): void => handleToggle(false)} isDark={false} />
      </ThemeSelectorStyled>
      <Box>
        <SelectInput
          value={theme.themeName}
          options={getThemeOptions()}
          onChange={(value): void => updateTheme({ themeName: (value as SelectInputOption)?.value as string })}
        />
      </Box>
    </Box>
  );
}
