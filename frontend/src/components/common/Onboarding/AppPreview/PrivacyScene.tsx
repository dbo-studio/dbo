import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import type { JSX } from 'react';
import {
  PreviewTreeStyled,
  SceneCaptionStyled,
  SceneStyled,
  UsageBarStyled,
  UsageRowStyled
} from './AppPreview.styled';
import PreviewTable from './PreviewTable';

const USAGE = [
  { name: locales.onboarding_scene_grid, share: 90 },
  { name: locales.onboarding_scene_editor, share: 65 },
  { name: locales.onboarding_scene_charts, share: 35 }
];

/** Privacy: usage counts on one side, the data itself blanked out on the other. Follows the switch below it. */
export default function PrivacyScene({ active }: { active: boolean }): JSX.Element {
  const enabled = useSettingStore((state) => state.general.enableAnalytics);

  return (
    <SceneStyled columns='minmax(0, 2fr) minmax(0, 3fr)'>
      <PreviewTreeStyled>
        <SceneCaptionStyled>
          <CustomIcon type='chart' size='xs' />
          {enabled ? locales.onboarding_scene_shared : locales.onboarding_scene_not_shared}
        </SceneCaptionStyled>
        {USAGE.map(({ name, share }) => (
          <UsageRowStyled key={name}>
            {name}
            <UsageBarStyled share={active && enabled ? share : 0} />
          </UsageRowStyled>
        ))}
      </PreviewTreeStyled>
      <div>
        <SceneCaptionStyled inset>
          <CustomIcon type='lock' size='xs' />
          {locales.onboarding_scene_private}
        </SceneCaptionStyled>
        <PreviewTable masked />
      </div>
    </SceneStyled>
  );
}
