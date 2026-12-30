import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { SettingRow } from '@/components/common/Settings/SettingRow/SettingRow';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import type { EditorSettings } from '@/store/settingStore/types';
import type { JSX } from 'react';

const OPTIONS: SelectInputOption[] = [
  { value: 'off', label: locales.live_check_off },
  { value: 'notProduction', label: locales.live_check_not_production },
  { value: 'all', label: locales.live_check_all }
];

export function LiveCheck(): JSX.Element {
  const liveCheck = useSettingStore((state) => state.editor.liveCheck);
  const updateEditor = useSettingStore((state) => state.updateEditor);

  return (
    <SettingRow
      id='general.liveCheck'
      label={locales.settings_live_check}
      description={locales.settings_live_check_hint}
      control={
        <SelectInput
          testId='settings-live-check'
          classNamePrefix='settings-live-check'
          value={liveCheck}
          options={OPTIONS}
          style={{ width: 220 }}
          menuPlacement='auto'
          onChange={(next): void => {
            const value = (next as SelectInputOption | null)?.value;
            if (value) updateEditor({ liveCheck: value as EditorSettings['liveCheck'] });
          }}
        />
      }
    />
  );
}
