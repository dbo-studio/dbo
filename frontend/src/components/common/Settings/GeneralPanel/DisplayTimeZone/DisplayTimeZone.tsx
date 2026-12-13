import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { SettingRow } from '@/components/common/Settings/SettingRow/SettingRow';
import { localTimeZone } from '@/core/utils/timeZoneDisplay';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { type JSX, useMemo } from 'react';

const zoneNames = (): string[] => {
  if (typeof Intl.supportedValuesOf !== 'function') {
    return [];
  }
  return Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC');
};

export function DisplayTimeZone(): JSX.Element {
  const setting = useSettingStore((state) => state.general.displayTimeZone || 'stored');
  const updateGeneral = useSettingStore((state) => state.updateGeneral);

  const options = useMemo((): SelectInputOption[] => {
    const local = localTimeZone();
    return [
      { value: 'stored', label: locales.grid_time_zone_stored },
      { value: 'local', label: `${locales.grid_time_zone_local} · ${local}` },
      { value: 'UTC', label: locales.grid_time_zone_utc },
      ...zoneNames().map((zone) => ({ value: zone, label: zone }))
    ];
  }, []);

  return (
    <SettingRow
      id='general.timezone'
      label={locales.settings_time_zone}
      description={locales.grid_time_zone_hint}
      control={
        <SelectInput
          testId='settings-timezone'
          classNamePrefix='settings-timezone'
          value={setting}
          options={options}
          style={{ width: 220 }}
          menuPlacement='auto'
          onChange={(next): void => {
            const value = (next as SelectInputOption | null)?.value;
            if (typeof value === 'string' && value !== setting) {
              updateGeneral({ displayTimeZone: value });
            }
          }}
        />
      }
    />
  );
}
