import { isLocalAgent, PROVIDER_NAMES } from '@/core/ai/providerNames';
import { onTabListKeyDown } from '@/core/utils/keyboard';
import { canManageAiSettings } from '@/core/auth/permissions';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useAuthStore } from '@/store/authStore/auth.store';
import type { AiProviderType } from '@/types';
import { Box, Typography } from '@mui/material';
import { useState, type JSX } from 'react';
import {
  AiProviderDetailStyled,
  AiProviderItemStyled,
  AiProviderListStyled,
  AiProvidersLayoutStyled,
  AiProvidersRailStyled
} from './AiProviders.styled';
import ProviderForm from './ProviderForm/ProviderForm';
import ProviderLogo from './ProviderLogo';
import { providerStatus } from './providerStatus';

export default function AiProvidersPanel(): JSX.Element {
  const providers = useAiStore((state) => state.providers);
  const mode = useAuthStore((s) => s.mode);
  const user = useAuthStore((s) => s.user);
  const canEdit = canManageAiSettings(mode, user);
  const [selectedId, setSelectedId] = useState<number | undefined>();

  const selected =
    providers?.find((item) => item.id === selectedId) ?? providers?.find((item) => item.isActive) ?? providers?.[0];
  const apiProviders = providers?.filter((item) => !isLocalAgent(item.type)) ?? [];
  // Local agents are hidden when the signed-in member does not have the ai.agents permission.
  const localAgents = providers?.filter((item) => isLocalAgent(item.type)) ?? [];

  const group = (label: string, items: AiProviderType[], testId: string): JSX.Element => (
    <Box data-testid={testId}>
      <Typography
        variant='overline'
        color='textSubdued'
        component='div'
        sx={{ px: 1, pb: 0.5, letterSpacing: '0.06em', lineHeight: 1.4 }}
      >
        {label}
      </Typography>
      <AiProviderListStyled role='tablist' aria-label={label} onKeyDown={onTabListKeyDown}>
        {items.map((item) => {
          const status = providerStatus(item);
          const isSelected = item.id === selected?.id;
          return (
            <AiProviderItemStyled
              key={item.id}
              role='tab'
              selected={isSelected}
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setSelectedId(item.id)}
              data-testid={`ai-provider-${item.type}`}
            >
              <ProviderLogo type={item.type} size={20} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant='body2' noWrap sx={{ fontWeight: isSelected ? 600 : 500, lineHeight: 1.3 }}>
                  {PROVIDER_NAMES[item.type]}
                </Typography>
                <Typography
                  variant='caption'
                  color={
                    status.tone === 'success'
                      ? 'success.main'
                      : status.tone === 'warning'
                        ? 'warning.main'
                        : 'text.secondary'
                  }
                  noWrap
                  component='div'
                  sx={{ lineHeight: 1.25 }}
                  data-testid={`ai-provider-status-${item.type}`}
                >
                  {status.label}
                </Typography>
              </Box>
            </AiProviderItemStyled>
          );
        })}
      </AiProviderListStyled>
    </Box>
  );

  return (
    <AiProvidersLayoutStyled>
      <AiProvidersRailStyled>
        {group(locales.ai_providers_api_group, apiProviders, 'ai-providers-api')}
        {localAgents.length > 0 ? group(locales.ai_providers_agents_group, localAgents, 'ai-providers-agents') : null}
      </AiProvidersRailStyled>

      {selected ? (
        <AiProviderDetailStyled>
          <ProviderForm key={selected.id} provider={selected} canEdit={canEdit} />
        </AiProviderDetailStyled>
      ) : null}
    </AiProvidersLayoutStyled>
  );
}
