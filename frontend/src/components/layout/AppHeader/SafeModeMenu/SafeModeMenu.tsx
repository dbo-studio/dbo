import api from '@/api';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { storeSafeModePassword } from '@/core/tauri/biometry';
import { resolveSafeModeGate } from '@/core/utils/safeModeGate';
import { useCurrentConnection } from '@/hooks';
import locales from '@/locales';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useSafeModePasswordStore } from '@/store/safeModePassword/safeModePassword.store';
import type { AgentTier, ConnectionEnv, ConnectionSafeMode } from '@/types';
import {
  Box,
  CircularProgress,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  Tooltip,
  useTheme
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, type MouseEvent, useState } from 'react';
import { toast } from 'sonner';

const AGENT_TIERS: AgentTier[] = ['read_only', 'data_write', 'schema_change'];
const ENVS: ConnectionEnv[] = ['', 'dev', 'uat', 'prod'];

type SafeModeOption = {
  value: ConnectionSafeMode;
  title: string;
  description: string;
  color: string;
  filled: boolean;
  group: 'silent' | 'alert' | 'safe';
};

const MODE_OPTIONS = (colors: { silent: string; alert: string; safe: string }): SafeModeOption[] => [
  {
    value: 'silent',
    title: locales.safe_mode_silent,
    description: locales.safe_mode_silent_desc,
    color: colors.silent,
    filled: true,
    group: 'silent'
  },
  {
    value: 'alert',
    title: locales.safe_mode_alert,
    description: locales.safe_mode_alert_desc,
    color: colors.alert,
    filled: true,
    group: 'alert'
  },
  {
    value: 'alert_write',
    title: locales.safe_mode_alert_write,
    description: locales.safe_mode_alert_write_desc,
    color: colors.alert,
    filled: false,
    group: 'alert'
  },
  {
    value: 'safe',
    title: locales.safe_mode_safe,
    description: locales.safe_mode_safe_desc,
    color: colors.safe,
    filled: true,
    group: 'safe'
  },
  {
    value: 'safe_write',
    title: locales.safe_mode_safe_write,
    description: locales.safe_mode_safe_write_desc,
    color: colors.safe,
    filled: false,
    group: 'safe'
  }
];

function normalizeMode(mode?: string): ConnectionSafeMode {
  switch (mode) {
    case 'alert':
    case 'alert_write':
    case 'safe':
    case 'safe_write':
    case 'silent':
      return mode;
    case 'full':
      return 'alert_write';
    case 'off':
      return 'silent';
    case 'read_only':
    case 'disallow_drop':
      return 'safe_write';
    default:
      return 'silent';
  }
}

export default function SafeModeMenu(): JSX.Element {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const currentConnection = useCurrentConnection();
  const updateConnections = useConnectionStore((state) => state.updateConnections);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const open = Boolean(anchorEl);

  const { data: passwordStatus } = useQuery({
    queryKey: ['safe-mode-password'],
    queryFn: api.safeMode.getStatus
  });

  const { mutateAsync: updateConnection, isPending } = useMutation({
    mutationFn: (payload: { safeMode: ConnectionSafeMode; safeModePassword?: string }) => {
      if (!currentConnection) {
        return Promise.reject(new Error('no connection'));
      }
      return api.connection.updateConnection(currentConnection.id, payload);
    }
  });

  const currentMode = normalizeMode(currentConnection?.safeMode);
  const options = MODE_OPTIONS({
    silent: theme.palette.text.secondary,
    alert: theme.palette.warning.main,
    safe: theme.palette.error.main
  });
  const activeOption = options.find((option) => option.value === currentMode) ?? options[0];
  const isSilent = currentMode === 'silent';
  const iconColor = isSilent ? undefined : activeOption.color;

  const handleOpen = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    setAnchorEl(event.currentTarget);
  };

  const handleClose = (): void => {
    setAnchorEl(null);
  };

  const applyMode = async (safeMode: ConnectionSafeMode, safeModePassword?: string): Promise<void> => {
    if (!currentConnection) return;
    const updated = await updateConnection({ safeMode, safeModePassword });
    const connections = useConnectionStore.getState().connections;
    if (connections) {
      updateConnections(connections.map((connection) => (connection.id === updated.id ? updated : connection)));
    }
    await queryClient.invalidateQueries({ queryKey: ['connections'] });
    toast.success(locales.safe_mode_updated);
    handleClose();
  };

  const agentTier = currentConnection?.agentTier ?? 'schema_change';

  // How far the AI agent may go on this connection; the server enforces it on every turn and apply.
  const handleTier = async (tier: AgentTier): Promise<void> => {
    handleClose();
    if (!currentConnection || tier === agentTier) return;
    try {
      const updated = await api.connection.updateConnection(currentConnection.id, { agentTier: tier });
      const connections = useConnectionStore.getState().connections;
      if (connections) {
        updateConnections(connections.map((connection) => (connection.id === updated.id ? updated : connection)));
      }
      toast.success(locales.ai_agent_tier_updated);
    } catch {
      toast.error(locales.safe_mode_update_failed);
    }
  };

  const env = currentConnection?.env ?? '';

  // Prod write-locks the connection on the server until the user types its name.
  const handleEnv = async (next: ConnectionEnv): Promise<void> => {
    handleClose();
    if (!currentConnection || next === env) return;
    try {
      const send = (): ReturnType<typeof api.connection.updateConnection> =>
        api.connection.updateConnection(currentConnection.id, { env: next });
      let updated;
      try {
        updated = await send();
      } catch (error) {
        // Lifting prod is a write: ask for the connection name, then try once more.
        if (!(await resolveSafeModeGate(error, currentConnection.id))) return;
        updated = await send();
      }
      const connections = useConnectionStore.getState().connections;
      if (connections) {
        updateConnections(connections.map((connection) => (connection.id === updated.id ? updated : connection)));
      }
      toast.success(locales.connection_env_updated);
    } catch {
      toast.error(locales.safe_mode_update_failed);
    }
  };

  const handleSelect = async (safeMode: ConnectionSafeMode): Promise<void> => {
    if (!currentConnection || safeMode === currentMode) {
      handleClose();
      return;
    }

    if (safeMode === 'silent' && currentMode !== 'silent') {
      handleClose();
      const result = await useSafeModePasswordStore.getState().request({
        connectionId: currentConnection.id,
        mode: 'unlock'
      });
      if (!result?.password) {
        return;
      }
      try {
        await applyMode(safeMode, result.password);
        void storeSafeModePassword(result.password);
      } catch {
        toast.error(locales.safe_mode_password_invalid);
      }
      return;
    }

    if (!passwordStatus?.configured) {
      handleClose();
      const status = await queryClient.fetchQuery({
        queryKey: ['safe-mode-password'],
        queryFn: api.safeMode.getStatus
      });
      if (!status.configured) {
        const result = await useSafeModePasswordStore.getState().request({
          mode: 'setup'
        });
        if (!result?.password) {
          return;
        }
        try {
          await api.safeMode.setPassword(result.password, result.confirm ?? result.password);
          await queryClient.invalidateQueries({ queryKey: ['safe-mode-password'] });
          void storeSafeModePassword(result.password);
          await applyMode(safeMode);
        } catch {
          toast.error(locales.safe_mode_update_failed);
        }
        return;
      }
    }

    try {
      await applyMode(safeMode);
    } catch {
      toast.error(locales.safe_mode_update_failed);
    }
  };

  return (
    <>
      <Tooltip title={locales.safe_mode}>
        <span>
          <IconButton
            aria-label={locales.safe_mode}
            data-testid='safe-mode-menu'
            data-icon={isSilent ? 'lock-open' : 'lock'}
            disabled={!currentConnection || isPending}
            onClick={handleOpen}
          >
            {isPending ? (
              <CircularProgress aria-label={locales.loading} size={18} />
            ) : (
              <CustomIcon type={isSilent ? 'lockOpen' : 'lock'} size='m' color={iconColor} />
            )}
          </IconButton>
        </span>
      </Tooltip>
      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={handleClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: {
              minWidth: 260,
              maxWidth: 320,
              py: 1
            }
          }
        }}
      >
        {options.map((option, index) => {
          const selected = option.value === currentMode;
          const prev = options[index - 1];
          const showDivider = prev && prev.group !== option.group;
          return (
            <Box key={option.value}>
              {showDivider && <Divider />}
              <MenuItem
                selected={selected}
                data-testid={`safe-mode-option-${option.value}`}
                onClick={() => void handleSelect(option.value)}
                sx={{ alignItems: 'flex-start', py: 1, px: 2 }}
              >
                <ListItemIcon sx={{ mt: 0.5, minWidth: 28 }}>
                  {option.value === 'silent' && selected ? (
                    <CustomIcon type='check' size='s' />
                  ) : (
                    <Box
                      sx={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        backgroundColor: option.filled ? option.color : 'transparent',
                        border: `2px solid ${option.color}`
                      }}
                    />
                  )}
                </ListItemIcon>
                <ListItemText
                  primary={option.title}
                  secondary={option.description}
                  slotProps={{
                    primary: {
                      variant: 'body2',
                      sx: { fontWeight: selected ? 600 : 400 }
                    },
                    secondary: {
                      variant: 'caption',
                      color: 'text.secondary',
                      sx: { whiteSpace: 'normal' }
                    }
                  }}
                />
              </MenuItem>
            </Box>
          );
        })}
        <Divider />
        <ListSubheader disableSticky sx={{ lineHeight: '28px' }}>
          {locales.ai_agent_tier}
        </ListSubheader>
        {AGENT_TIERS.map((tier) => (
          <MenuItem
            key={tier}
            selected={tier === agentTier}
            data-testid={`ai-agent-tier-${tier}`}
            onClick={() => void handleTier(tier)}
            sx={{ py: 0.75, px: 2 }}
          >
            <ListItemIcon sx={{ minWidth: 28 }}>
              {tier === agentTier ? <CustomIcon type='check' size='s' /> : null}
            </ListItemIcon>
            <ListItemText
              primary={locales[`ai_agent_tier_${tier}`]}
              secondary={locales[`ai_agent_tier_${tier}_desc`]}
              slotProps={{
                primary: { variant: 'body2' },
                secondary: { variant: 'caption', color: 'text.secondary', sx: { whiteSpace: 'normal' } }
              }}
            />
          </MenuItem>
        ))}
        <Divider />
        <ListSubheader disableSticky sx={{ lineHeight: '28px' }}>
          {locales.connection_env}
        </ListSubheader>
        {ENVS.map((value) => (
          <MenuItem
            key={value || 'none'}
            selected={value === env}
            data-testid={`connection-env-${value || 'none'}`}
            onClick={() => void handleEnv(value)}
            sx={{ py: 0.75, px: 2 }}
          >
            <ListItemIcon sx={{ minWidth: 28 }}>
              {value === env ? <CustomIcon type='check' size='s' /> : null}
            </ListItemIcon>
            <ListItemText
              primary={locales[`connection_env_${value || 'none'}`]}
              slotProps={{ primary: { variant: 'body2' } }}
            />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
