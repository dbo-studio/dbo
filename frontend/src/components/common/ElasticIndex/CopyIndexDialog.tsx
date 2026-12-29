import FieldInput from '@/components/base/FieldInput/FieldInput';
import Segmented from '@/components/base/Segmented/Segmented';
import { elasticErrorText, elasticGet, elasticIndexPath, elasticRequest } from '@/core/db/elasticRequest';
import { elasticQueryOf } from '@/core/db/elasticQuery';
import locales from '@/locales';
import { taskDone, taskProgress, type ElasticTask } from '@/core/db/elasticTask';
import { useTreeStore } from '@/store/treeStore/tree.store';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  Typography
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useEffect, useState } from 'react';
import { toast } from 'sonner';

type Props = { connectionId: number; index: string; onClose: () => void };
type TaskState = {
  completed: boolean;
  task: ElasticTask;
  error?: { reason?: string };
  response?: { canceled?: string; failures?: { cause?: { reason?: string } }[] };
};

/** Copies documents (reindex, as a background task with progress and cancel) or the whole index (clone). */
export default function CopyIndexDialog({ connectionId, index, onClose }: Props): JSX.Element {
  const [mode, setMode] = useState<'reindex' | 'clone'>('reindex');
  const [source, setSource] = useState(index);
  const [dest, setDest] = useState('');
  const [filter, setFilter] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taskId, setTaskId] = useState('');

  const task = useQuery({
    queryKey: ['elastic', connectionId, 'copy-task', taskId],
    queryFn: () => elasticGet<TaskState>(connectionId, `/_tasks/${encodeURIComponent(taskId)}`),
    enabled: !!taskId,
    refetchInterval: (q) => (q.state.data?.completed || q.state.error ? false : 1000),
    retry: false
  });
  const state = task.data;
  const failure = state?.error?.reason ?? state?.response?.failures?.[0]?.cause?.reason;
  const canceled = state?.response?.canceled;

  useEffect(() => {
    if (state?.completed) void useTreeStore.getState().reloadTree(false);
  }, [state?.completed]);

  const reindex = async (): Promise<void> => {
    const res = await elasticRequest<{ task: string }>(
      connectionId,
      'POST',
      '/_reindex?wait_for_completion=false&refresh=true',
      {
        conflicts: 'proceed',
        source: { index: source.trim(), ...(filter.trim() ? { query: elasticQueryOf(filter) } : {}) },
        // "create" leaves a document that is already in the target alone.
        dest: { index: dest.trim(), op_type: overwrite ? 'index' : 'create' }
      }
    );
    if (res) setTaskId(res.task);
  };

  const clone = async (): Promise<void> => {
    const from = `/${elasticIndexPath(source.trim())}`;
    const to = `/${elasticIndexPath(dest.trim())}`;
    const settings = await elasticGet<Record<string, { settings: Record<string, string> }>>(
      connectionId,
      `${from}/_settings?flat_settings=true`
    );
    const blocked = Object.values(settings)[0]?.settings['index.blocks.write'] === 'true';

    // Cloning needs a read-only source. Put it back as it was, even when the clone fails.
    if (!blocked) {
      const set = await elasticRequest(connectionId, 'PUT', `${from}/_settings`, { 'index.blocks.write': true });
      if (!set) return;
    }
    let cloned: unknown;
    try {
      cloned = await elasticRequest(connectionId, 'POST', `${from}/_clone${to}`, {}, true);
    } finally {
      if (!blocked) {
        await elasticRequest(connectionId, 'PUT', `${from}/_settings`, { 'index.blocks.write': null }, true);
      }
    }
    if (!cloned) return;
    // The clone inherits the block that made it possible.
    await elasticRequest(connectionId, 'PUT', `${to}/_settings`, { 'index.blocks.write': null }, true);
    toast.success(locales.es_clone_done.replace('{name}', dest.trim()));
    onClose();
    await useTreeStore.getState().reloadTree(false);
  };

  const start = async (): Promise<void> => {
    setBusy(true);
    try {
      await (mode === 'reindex' ? reindex() : clone());
    } catch (error) {
      const text = error instanceof SyntaxError ? locales.es_invalid_json : elasticErrorText(error);
      toast.error(text ?? locales.action_failed);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (): Promise<void> => {
    try {
      await elasticRequest(connectionId, 'POST', `/_tasks/${encodeURIComponent(taskId)}/_cancel`, undefined, true);
    } catch (error) {
      toast.error(elasticErrorText(error) ?? locales.action_failed);
    }
  };

  const total = state?.task.status?.total ?? 0;
  const input = (
    label: string,
    value: string,
    set: (v: string) => void,
    name: string,
    placeholder = ''
  ): JSX.Element => (
    <FieldInput
      fullWidth
      label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e): void => set(e.target.value)}
      inputProps={{ 'aria-label': name }}
    />
  );

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth='sm' data-testid='es-copy-index'>
      <DialogTitle>{locales.es_copy_index}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {taskId ? (
          <>
            <Typography>
              {source} → {dest}
            </Typography>
            <LinearProgress
              variant={total ? 'determinate' : 'indeterminate'}
              value={state && total ? Math.min(100, (taskDone(state.task) / total) * 100) : 0}
            />
            <Typography variant='body2' data-testid='es-copy-progress'>
              {state ? taskProgress(state.task) : ''}
            </Typography>
            {task.isError && <Alert severity='error'>{elasticErrorText(task.error) ?? locales.action_failed}</Alert>}
            {state?.completed && (
              <Alert severity={failure ? 'error' : canceled ? 'warning' : 'success'} data-testid='es-copy-result'>
                {failure ?? (canceled ? locales.es_copy_canceled : locales.es_copy_done)}
              </Alert>
            )}
          </>
        ) : (
          <>
            <Segmented
              value={mode}
              onChange={setMode}
              testId='es-copy-mode'
              options={[
                { value: 'reindex', label: locales.es_reindex },
                { value: 'clone', label: locales.es_clone }
              ]}
            />
            <Typography variant='caption' color='text.secondary'>
              {mode === 'reindex' ? locales.es_reindex_hint : locales.es_clone_hint}
            </Typography>
            {input(locales.es_source, source, setSource, 'es-copy-source')}
            {input(locales.es_dest, dest, setDest, 'es-copy-dest')}
            {mode === 'reindex' && (
              <>
                {input(locales.es_only_matching, filter, setFilter, 'es-copy-filter', 'status:active')}
                <FormControlLabel
                  control={<Checkbox checked={overwrite} onChange={(e): void => setOverwrite(e.target.checked)} />}
                  label={locales.es_overwrite}
                />
              </>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{taskId ? locales.close : locales.cancel}</Button>
        {taskId
          ? !state?.completed && (
              <Button color='error' onClick={(): void => void cancel()}>
                {locales.es_cancel_task}
              </Button>
            )
          : null}
        {!taskId && (
          <Button
            variant='contained'
            disabled={busy || !source.trim() || !dest.trim() || source.trim() === dest.trim()}
            onClick={(): void => void start()}
          >
            {locales.es_start}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
