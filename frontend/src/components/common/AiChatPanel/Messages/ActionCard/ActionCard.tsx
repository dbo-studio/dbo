import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import locales from '@/locales';
import type { AiAction, AiActionEnd } from '@/types';
import { Button, Stack, Typography, useTheme } from '@mui/material';
import { type JSX, useState } from 'react';
import { AgentCardBodyStyled, AgentCardStyled, CardActionsStyled } from '../AgentCards.styled';
import ActionJobStatus from './ActionJobStatus/ActionJobStatus';
import { useActionCard } from './useActionCard';

const ICONS = { backup: 'backup', download: 'download', restore: 'history', copy: 'copy' } as const;

const endName = (end?: AiActionEnd): string =>
  end ? [end.connectionName, end.database].filter(Boolean).join(' / ') : '';

const title = (action: AiAction): string => {
  const name = action.kind === 'backup' || action.kind === 'copy' ? endName(action.source) : (action.fileName ?? '');
  const template = {
    backup: locales.ai_action_backup,
    download: locales.ai_action_download,
    restore: locales.ai_action_restore,
    copy: locales.ai_action_copy
  }[action.kind];
  return template.replace('{name}', name);
};

const STATUS = {
  pending: locales.ai_action_pending,
  queued: locales.ai_action_queued,
  rejected: locales.ai_action_rejected,
  ready: ''
} as const;

/**
 * A backup or download the agent started, or a restore or copy it proposed. A restore or copy runs only when the
 * user types the target database name and approves it here.
 */
export default function ActionCard({ action: initial }: { action: AiAction }): JSX.Element {
  const theme = useTheme();
  const { action, locked, review, download } = useActionCard(initial);
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');

  const pending = action.status === 'pending';
  const confirmName = action.target?.database ?? '';
  const canApprove = confirmName !== '' && typed === confirmName && (!action.encrypted || passphrase !== '');
  const options = action.restore ?? action.copy;

  return (
    <AgentCardStyled
      data-testid='ai-action-card'
      data-kind={action.kind}
      data-status={action.status}
      accent={pending ? theme.palette.warning.main : undefined}
    >
      <Stack direction='row' spacing={0.75} sx={{ alignItems: 'center', px: 1, py: 0.75, minWidth: 0 }}>
        <CustomIcon type={ICONS[action.kind]} size='s' />
        <Typography variant='caption' noWrap sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>
          {title(action)}
        </Typography>
        <Typography variant='caption' color={pending ? 'warning.main' : 'text.secondary'}>
          {STATUS[action.status]}
        </Typography>
      </Stack>
      <AgentCardBodyStyled>
        {action.target && (
          <Typography variant='caption' color='text.secondary'>
            {locales.ai_action_from_to
              .replace('{from}', action.kind === 'restore' ? (action.fileName ?? '') : endName(action.source))
              .replace('{to}', endName(action.target))}
          </Typography>
        )}
        {action.savePath && (
          <Typography variant='caption' color='text.secondary'>
            {locales.ai_action_save_path.replace('{path}', action.savePath)}
          </Typography>
        )}
        {pending && options?.createDatabase && (
          <Typography variant='caption' color='text.secondary'>
            {locales.ai_action_create_db.replace('{database}', confirmName)}
          </Typography>
        )}
        {pending && options?.safetyBackup && (
          <Typography variant='caption' color='text.secondary'>
            {locales.ai_action_safety}
          </Typography>
        )}

        {pending && (
          <>
            <Typography variant='caption' color='error.main'>
              {locales.ai_action_warning.replace('{target}', endName(action.target))}
            </Typography>
            {action.encrypted && (
              <FieldInput
                name='ai-action-passphrase'
                type='password'
                label={locales.backup_passphrase}
                margin='none'
                disabled={locked}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            )}
            <FieldInput
              name='ai-action-confirm'
              label={`${locales.backup_restore_type_name}: ${confirmName}`}
              margin='none'
              disabled={locked}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <CardActionsStyled>
              <Button data-testid='ai-action-reject' disabled={locked} onClick={() => void review(false)}>
                {locales.ai_reject}
              </Button>
              <Button
                data-testid='ai-action-approve'
                variant='contained'
                color='error'
                disabled={!canApprove || locked}
                onClick={() => void review(true, typed, passphrase)}
              >
                {locales.ai_action_approve}
              </Button>
            </CardActionsStyled>
          </>
        )}

        {action.backupJobId !== undefined && (
          <ActionJobStatus jobId={action.backupJobId} label={locales.ai_action_job_backup} />
        )}
        {action.jobId !== undefined && (
          <ActionJobStatus
            jobId={action.jobId}
            label={action.kind === 'backup' ? locales.ai_action_job_backup : locales.ai_action_job_restore}
          />
        )}

        {download && (
          <CardActionsStyled>
            <Button data-testid='ai-action-download' variant='outlined' onClick={() => void download()}>
              {locales.backup_download}
            </Button>
          </CardActionsStyled>
        )}
      </AgentCardBodyStyled>
    </AgentCardStyled>
  );
}
