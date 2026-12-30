import SelectInput from '@/components/base/SelectInput/SelectInput';
import { SelectInputOption } from '@/components/base/SelectInput/types';
import { getThemeOptions } from '@/core/theme/themeRegistry';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { Box, Divider, Typography, useMediaQuery } from '@mui/material';
import { type JSX, useEffect } from 'react';
import ThemeModeSwitch from '../../../ThemeModeSwitch/ThemeModeSwitch';
import { SettingRow } from '../../SettingRow/SettingRow';

export default function Theme(): JSX.Element {
  const theme = useSettingStore((state) => state.theme);
  const updateTheme = useSettingStore((state) => state.updateTheme);
  const prefersDarkMode = useMediaQuery('(prefers-color-scheme: dark)');

  useEffect(() => {
    if (theme.isDark === undefined && prefersDarkMode) {
      updateTheme({ isDark: prefersDarkMode });
    }
  }, [theme.isDark, prefersDarkMode, updateTheme]);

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
      <SettingRow label={locales.dark_mode} control={<ThemeModeSwitch />} />
      <Box sx={{ mt: 2 }}>
        <SelectInput
          value={theme.themeName}
          options={getThemeOptions()}
          onChange={(value): void => updateTheme({ themeName: (value as SelectInputOption)?.value as string })}
        />
      </Box>
    </Box>
  );
}
