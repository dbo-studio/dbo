import AiSetupPopover from '@/components/common/AiSetupPopover/AiSetupPopover';
import ProviderLogo from '@/components/common/Settings/AiPanel/AiProvidersPanel/ProviderLogo';
import { canManageAiSettings } from '@/core/auth/permissions';
import { openSettings } from '@/core/settings/openSettings';
import locales from '@/locales';
import { useAuthStore } from '@/store/authStore/auth.store';
import type { AiProviderType } from '@/types';
import { Button, Stack, Typography } from '@mui/material';
import { useState, type JSX } from 'react';
import { EmptyLayoutStyled } from '../ChatEmptyState.styled';
import { NoProviderColumnStyled, ProviderListStyled, ProviderNameStyled } from './NoProviderState.styled';

const PROVIDERS: { id: AiProviderType['type']; name: string }[] = [
  { id: 'openai', name: 'OpenAI' },
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'ollama', name: 'Ollama' }
];

/** No provider yet: which providers work, and the fastest way to connect one. */
export default function NoProviderState(): JSX.Element {
  const mode = useAuthStore((s) => s.mode);
  const user = useAuthStore((s) => s.user);
  const canEdit = canManageAiSettings(mode, user);
  const [setupAnchor, setSetupAnchor] = useState<HTMLElement | null>(null);

  return (
    <EmptyLayoutStyled $centered data-testid='ai-chat-empty'>
      <NoProviderColumnStyled>
        <div>
          <Typography variant='subtitle1' color='textTitle'>
            {locales.ai_no_provider_title}
          </Typography>
          <Typography variant='body2' color='textSubdued' sx={{ mt: 0.5 }}>
            {canEdit ? locales.ai_no_provider_subtitle : locales.ai_providers_no_permission}
          </Typography>
        </div>

        <ProviderListStyled>
          {PROVIDERS.map((provider) => (
            <ProviderNameStyled key={provider.id}>
              <ProviderLogo type={provider.id} size={14} />
              <Typography variant='caption' color='textSubdued'>
                {provider.name}
              </Typography>
            </ProviderNameStyled>
          ))}
        </ProviderListStyled>

        <Stack direction='row' spacing={1}>
          {canEdit && (
            <Button
              variant='contained'
              onClick={(e) => setSetupAnchor(e.currentTarget)}
              data-testid='ai-empty-quick-setup'
            >
              {locales.ai_quick_setup}
            </Button>
          )}
          <Button
            variant={canEdit ? 'outlined' : 'contained'}
            onClick={() => openSettings({ section: 3, aiTab: 'providers', highlightId: 'ai.providers' })}
            data-testid='ai-empty-open-settings'
          >
            {locales.ai_open_ai_settings}
          </Button>
        </Stack>
      </NoProviderColumnStyled>
      <AiSetupPopover open={!!setupAnchor} anchorEl={setupAnchor} onClose={() => setSetupAnchor(null)} />
    </EmptyLayoutStyled>
  );
}
