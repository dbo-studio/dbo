import { useJob } from '@/hooks/useJob';
import locales from '@/locales';
import { LinearProgress, Stack, Typography } from '@mui/material';
import type { JSX } from 'react';

/** One job of an action: its progress while it runs, then how it ended. */
export default function ActionJobStatus({ jobId, label }: { jobId: number; label: string }): JSX.Element {
  const { job } = useJob(jobId);
  const status = job?.status ?? 'pending';
  const running = status === 'pending' || status === 'running';

  const text = {
    pending: locales.ai_action_job_waiting,
    running: [`${job?.progress ?? 0}%`, job?.message].filter(Boolean).join(' · '),
    completed: locales.ai_action_job_done,
    failed: locales.ai_action_job_failed,
    canceled: locales.ai_action_job_canceled
  }[status];

  return (
    <Stack spacing={0.5} data-testid='ai-action-job' data-status={status}>
      <Stack direction='row' spacing={1} sx={{ justifyContent: 'space-between', minWidth: 0 }}>
        <Typography variant='caption'>{label}</Typography>
        <Typography variant='caption' noWrap color={status === 'failed' ? 'error.main' : 'text.secondary'}>
          {text}
        </Typography>
      </Stack>
      {running && (
        <LinearProgress
          variant={job?.progress ? 'determinate' : 'indeterminate'}
          value={job?.progress ?? 0}
          aria-label={label}
        />
      )}
      {status === 'failed' && job?.error && (
        <Typography variant='caption' color='error.main' sx={{ wordBreak: 'break-word' }}>
          {job.error}
        </Typography>
      )}
    </Stack>
  );
}
