import api from '@/api';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { isProviderReady } from '@/core/ai/aiStatus';
import { PROVIDER_NAMES } from '@/core/ai/providerNames';
import { EFFORT_LEVELS, effortLabel, supportsReasoningEffort } from '@/core/ai/reasoningEffort';
import { formatContextWindow, getModelCapabilities } from '@/core/ai/modelCapabilities';
import { openSettings } from '@/core/settings/openSettings';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import type { AiProviderType, AiReasoningEffort } from '@/types';
import { Divider, ListSubheader, Menu, MenuItem, Tooltip, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { useAiChatMode } from '../../hooks/useAiChatMode';
import {
  CapabilityIconStyled,
  ModelButtonStyled,
  ProvidersStyled,
  VisuallyHidden,
  visuallyHiddenSx
} from './Providers.styled';
import { variables } from '@/core/theme/variables';
import CapabilityBadge from './CapabilityBadge/CapabilityBadge';

/** Composer footer model & effort picker: switches active provider, model, and reasoning effort in one step. */
export default function Providers(): JSX.Element {
  const providers = useAiStore((state) => state.providers);
  const updateProviders = useAiStore((state) => state.updateProviders);
  const [mode] = useAiChatMode();
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [effortAnchorEl, setEffortAnchorEl] = useState<HTMLElement | null>(null);
  const active = providers?.find((item) => item.isActive);
  const activeCaps = getModelCapabilities(active?.type, active?.model);
  const canEffort = supportsReasoningEffort(active?.type);
  const activeEffort: AiReasoningEffort = active?.reasoningEffort ?? '';

  const { mutateAsync: updateProviderMutation, isPending } = useMutation<
    AiProviderType,
    unknown,
    { providerId: number; data: Partial<AiProviderType> }
  >({
    mutationFn: ({ providerId, data }) => api.aiProvider.updateProvider(providerId, data)
  });

  const handleSelect = async (provider: AiProviderType, model: string): Promise<void> => {
    setAnchorEl(null);
    if (provider.isActive && provider.model === model) return;

    try {
      const res = await updateProviderMutation({ providerId: provider.id, data: { isActive: true, model } });
      updateProviders((providers ?? []).map((item) => (item.id === res.id ? res : { ...item, isActive: false })));
    } catch {
      /* ignored */
    }
  };

  const handleSelectEffort = async (effort: AiReasoningEffort): Promise<void> => {
    setEffortAnchorEl(null);
    if (!active || activeEffort === effort) return;

    try {
      const res = await updateProviderMutation({ providerId: active.id, data: { reasoningEffort: effort } });
      updateProviders((providers ?? []).map((item) => (item.id === res.id ? res : item)));
    } catch {
      /* ignored */
    }
  };

  const handleManage = (): void => {
    setAnchorEl(null);
    openSettings({ section: 3, aiTab: 'providers', highlightId: 'ai.providers' });
  };

  const selectable = (providers ?? []).filter((item) => isProviderReady(item) && item.models.length > 0);

  return (
    <ProvidersStyled>
      <Tooltip
        title={active ? `${PROVIDER_NAMES[active.type]} · ${active.model}` : locales.ai_select_model}
        enterDelay={700}
      >
        <ModelButtonStyled
          size='small'
          disabled={isPending}
          onClick={(event) => setAnchorEl(event.currentTarget)}
          data-testid='ai-model-picker'
        >
          {/* The org prefix (unsloth/) wastes the little room there is; the tooltip keeps the full id. */}
          <span className='model-label'>{active ? active.model.split('/').pop() : locales.ai_select_model}</span>
          <CustomIcon type='chevronDown' size='xs' />
        </ModelButtonStyled>
      </Tooltip>
      {active && canEffort ? (
        <Tooltip title={`${locales.ai_effort_picker_tooltip}: ${effortLabel(activeEffort)}`} enterDelay={700}>
          <ModelButtonStyled
            size='small'
            disabled={isPending}
            onClick={(event) => setEffortAnchorEl(event.currentTarget)}
            data-testid='ai-effort-picker'
            sx={{ color: activeEffort ? 'primary.main' : 'text.secondary' }}
          >
            <span className='model-label'>{effortLabel(activeEffort)}</span>
            <CustomIcon type='chevronDown' size='xs' />
          </ModelButtonStyled>
        </Tooltip>
      ) : null}
      {active && mode === 'agent' && (
        <Tooltip
          enterDelay={500}
          title={
            activeCaps.tools
              ? `${locales.ai_tools_supported_desc}${activeCaps.contextWindow ? ` · ${formatContextWindow(activeCaps.contextWindow)}` : ''}`
              : locales.ai_no_tools_desc
          }
        >
          {/* An icon keeps the footer narrow; the label stays for screen readers. */}
          <CapabilityIconStyled
            data-testid='ai-model-capability'
            data-tools={activeCaps.tools}
            warn={!activeCaps.tools}
            // A model that does support tools needs no badge: only a warning earns the space.
            sx={activeCaps.tools ? visuallyHiddenSx : undefined}
          >
            <CustomIcon type={activeCaps.tools ? 'check' : 'stop'} size='xs' />
            <VisuallyHidden>
              {activeCaps.tools
                ? `${locales.ai_tools_supported}${activeCaps.contextWindow ? ` · ${formatContextWindow(activeCaps.contextWindow)}` : ''}`
                : locales.ai_no_tools}
            </VisuallyHidden>
          </CapabilityIconStyled>
        </Tooltip>
      )}
      <Menu
        open={!!anchorEl}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { maxHeight: 360, minWidth: 240 } } }}
      >
        {selectable.flatMap((provider) => [
          <ListSubheader
            disableSticky
            key={`h-${provider.id}`}
            sx={{ lineHeight: '28px', fontSize: variables.fontSize.xs }}
          >
            {PROVIDER_NAMES[provider.type]}
          </ListSubheader>,
          ...provider.models.map((model) => (
            <MenuItem
              key={`${provider.id}-${model}`}
              dense
              selected={provider.isActive && provider.model === model}
              onClick={() => void handleSelect(provider, model)}
              sx={{ gap: 1, justifyContent: 'space-between' }}
            >
              <Typography variant='body2' noWrap>
                {model}
              </Typography>
              <CapabilityBadge provider={provider} model={model} />
            </MenuItem>
          ))
        ])}
        <Divider />
        <MenuItem dense onClick={handleManage} data-testid='ai-manage-providers'>
          <Typography variant='body2' color='textSubdued'>
            {locales.ai_manage_providers}
          </Typography>
        </MenuItem>
      </Menu>
      <Menu
        open={!!effortAnchorEl}
        anchorEl={effortAnchorEl}
        onClose={() => setEffortAnchorEl(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { minWidth: 150 } } }}
      >
        <ListSubheader disableSticky sx={{ lineHeight: '28px', fontSize: variables.fontSize.xs }}>
          {locales.ai_reasoning_effort}
        </ListSubheader>
        {EFFORT_LEVELS.map((level) => (
          <MenuItem
            key={level || 'default'}
            dense
            selected={activeEffort === level}
            onClick={() => void handleSelectEffort(level)}
            data-testid={`ai-effort-option-${level || 'default'}`}
          >
            <Typography variant='body2'>{effortLabel(level)}</Typography>
          </MenuItem>
        ))}
      </Menu>
    </ProvidersStyled>
  );
}
