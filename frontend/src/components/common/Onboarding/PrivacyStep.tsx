import { SettingRow } from '@/components/common/Settings/SettingRow/SettingRow';
import { useAnalyticsSetting } from '@/hooks/useAnalyticsSetting';
import locales from '@/locales';
import { Box, Switch, Typography } from '@mui/material';
import type { JSX } from 'react';

/** The analytics choice, explained, with its switch. Same setting as Settings, General. */
export default function PrivacyStep(): JSX.Element {
  const [enabled, setEnabled] = useAnalyticsSetting();

  return (
    <Box data-testid='onboarding-privacy'>
      <SettingRow
        label={locales.onboarding_privacy_switch}
        description={
          <Typography variant='caption' component='div' data-testid='onboarding-analytics-state'>
            {enabled ? locales.onboarding_privacy_on : locales.onboarding_privacy_off}
          </Typography>
        }
        control={
          <Switch
            checked={enabled}
            onChange={(event): void => setEnabled(event.target.checked)}
            slotProps={{ input: { 'aria-label': locales.onboarding_privacy_switch } }}
            data-testid='onboarding-analytics'
          />
        }
      />
      <SettingRow
        label={locales.onboarding_privacy_sent}
        description={locales.onboarding_privacy_sent_body}
        control={null}
      />
      <SettingRow
        label={locales.onboarding_privacy_never}
        description={locales.onboarding_privacy_never_body}
        control={null}
      />
    </Box>
  );
}
