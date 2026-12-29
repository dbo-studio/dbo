import { SettingRow } from '@/components/common/Settings/SettingRow/SettingRow';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { Switch } from '@mui/material';
import type { JSX } from 'react';

export function ReopenFiles(): JSX.Element | null {
  const desktop = useIsDesktop();
  const reopen = useSettingStore((state) => state.general.reopenSqlFiles);
  const updateGeneral = useSettingStore((state) => state.updateGeneral);

  if (!desktop) return null;

  return (
    <SettingRow
      id='general.reopenFiles'
      label={locales.reopen_files}
      description={locales.reopen_files_hint}
      control={
        <Switch
          checked={reopen}
          slotProps={{ input: { 'aria-label': locales.reopen_files } }}
          onChange={(event): void => updateGeneral({ reopenSqlFiles: event.target.checked })}
        />
      }
    />
  );
}
