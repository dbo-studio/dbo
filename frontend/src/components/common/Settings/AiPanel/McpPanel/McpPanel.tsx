import api from '@/api';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import SyntaxHighlighter from '@/components/base/SyntaxHighlighter/SyntaxHighlighter';
import locales from '@/locales';
import { Alert, Button, Chip, FormControlLabel, IconButton, Stack, Switch, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { McpSectionStyled } from '../AiPanel.styled';
import { buildMcpClientConfigs, type McpClientId } from './mcpConfigs';
import { McpConfigHeaderStyled, McpConfigSectionStyled } from './McpPanel.styled';
import McpStatusRow from './McpStatusRow/McpStatusRow';
import { monoChipSx } from './McpStatusRow/McpStatusRow.styled';

export default function McpPanel() {
  const queryClient = useQueryClient();
  const [selectedClient, setSelectedClient] = useState<McpClientId>('claude-code');

  const { data: status } = useQuery({
    queryKey: ['mcp-status'],
    queryFn: api.mcp.getStatus
  });

  const token = status?.token;

  const updateMutation = useMutation({
    mutationFn: api.mcp.update,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-status'] });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.enabled ? locales.mcp_enable : locales.mcp_disable);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    }
  });

  const rebindMutation = useMutation({
    mutationFn: api.mcp.rebind,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-status'] });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(locales.mcp_find_port);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    }
  });

  const regenerateMutation = useMutation({
    mutationFn: api.mcp.regenerateToken,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-status'] });
      toast.success(locales.mcp_regenerate_token);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    }
  });

  const clientConfigs = useMemo(() => {
    // Shown even while MCP is off: only a fresh token is readable, so fall back to a placeholder.
    return buildMcpClientConfigs(status?.proxyUrl ?? 'http://127.0.0.1:8080/api/mcp', token ?? '<YOUR_TOKEN>');
  }, [status?.proxyUrl, token]);

  const selectedConfig = useMemo(
    () => clientConfigs.find((config) => config.id === selectedClient),
    [clientConfigs, selectedClient]
  );

  const clientSelectOptions = useMemo(
    () => [
      { label: locales.mcp_config_claude_code, value: 'claude-code' as const },
      { label: locales.mcp_config_cursor, value: 'cursor' as const },
      { label: locales.mcp_config_claude, value: 'claude' as const },
      { label: locales.mcp_config_copilot, value: 'copilot' as const }
    ],
    []
  );

  const handleCopy = async (value: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(locales.copied);
    } catch {
      toast.error(locales.mcp_copy_failed);
    }
  };

  return (
    <Stack spacing={2} sx={{ pt: 2 }}>
      <Alert severity='warning'>{locales.mcp_security_warning}</Alert>

      <FormControlLabel
        control={
          <Switch
            checked={status?.enabled ?? false}
            disabled={updateMutation.isPending}
            onChange={(_, checked) => {
              void updateMutation.mutateAsync({ enabled: checked });
            }}
          />
        }
        label={locales.mcp_enable}
      />

      {status && (
        <McpSectionStyled>
          <McpStatusRow label={locales.mcp_status_label}>
            <Chip
              color={status.running ? 'success' : 'default'}
              variant={status.running ? 'filled' : 'outlined'}
              label={status.running ? locales.mcp_status_running : locales.mcp_status_stopped}
            />
          </McpStatusRow>

          {status.enabled && (
            <McpStatusRow label={locales.mcp_health_label}>
              <Chip
                color={status.healthy ? 'success' : 'warning'}
                variant='outlined'
                label={status.healthy ? locales.mcp_healthy : locales.mcp_unhealthy}
              />
            </McpStatusRow>
          )}

          <McpStatusRow label={locales.mcp_proxy_label}>
            <Chip variant='outlined' label={status.proxyUrl} sx={monoChipSx} />
          </McpStatusRow>

          {status.tokenMasked && (
            <McpStatusRow label={locales.mcp_token_label}>
              <Chip variant='outlined' label={token ?? status.tokenMasked} sx={monoChipSx} />
              {token && (
                <IconButton onClick={() => void handleCopy(token)} aria-label={locales.copy}>
                  <CustomIcon type='copy' size='xs' />
                </IconButton>
              )}
            </McpStatusRow>
          )}

          {!status.healthy && status.enabled && (
            <Alert severity='warning' sx={{ py: 0.5 }}>
              {status.error || locales.mcp_unhealthy_hint}
            </Alert>
          )}

          {status.enabled && !!status.error && (
            <Button
              variant='outlined'
              disabled={rebindMutation.isPending}
              onClick={() => void rebindMutation.mutateAsync()}
            >
              {locales.mcp_find_port}
            </Button>
          )}
        </McpSectionStyled>
      )}

      {!status?.enabled && <Alert severity='info'>{locales.mcp_enable_to_connect}</Alert>}
      {status?.enabled && !token && <Alert severity='info'>{locales.mcp_regenerate_to_copy}</Alert>}

      {selectedConfig && (
        <Stack spacing={1.5}>
          <SelectInput
            label={locales.mcp_client_label}
            value={selectedClient}
            options={clientSelectOptions}
            onChange={(option) => {
              const value = (option as SelectInputOption)?.value;
              if (value === 'claude-code' || value === 'cursor' || value === 'claude' || value === 'copilot') {
                setSelectedClient(value);
              }
            }}
          />

          <McpConfigSectionStyled>
            <McpConfigHeaderStyled>
              <Typography variant='caption' color='text.secondary'>
                {token ? locales.mcp_config_ready : locales.mcp_config_placeholder}
              </Typography>
              <IconButton
                disabled={!token}
                onClick={() => void handleCopy(selectedConfig.value)}
                aria-label={locales.copy}
              >
                <CustomIcon type='copy' size='xs' />
              </IconButton>
            </McpConfigHeaderStyled>

            <SyntaxHighlighter value={selectedConfig.value} lang={selectedConfig.lang} />
          </McpConfigSectionStyled>

          <Typography variant='caption' color='text.secondary'>
            {locales[selectedConfig.hintKey]}
          </Typography>
        </Stack>
      )}

      {status?.enabled && (
        <Button
          variant='outlined'
          disabled={regenerateMutation.isPending}
          onClick={() => void regenerateMutation.mutateAsync()}
        >
          {locales.mcp_regenerate_token}
        </Button>
      )}
    </Stack>
  );
}
