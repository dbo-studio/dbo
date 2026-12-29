import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { useElasticDialogStore } from '@/store/elasticDialog/elasticDialog.store';
import { Box, Button, Typography } from '@mui/material';
import type { JSX } from 'react';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import ServerRowActions from '@/components/common/ServerPanel/ServerRowActions';
import type { ServerToolProps } from '@/components/common/ServerPanel/serverPanelShared';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { taskProgress, type ElasticTask } from '@/core/db/elasticTask';
import { useElasticGet, useElasticRun } from '@/hooks/useElastic';

type TaskList = { nodes?: Record<string, { name?: string; tasks: Record<string, ElasticTask> }> };
type PendingTask = { insert_order: number; priority: string; source: string; time_in_queue_millis: number };

export default function ElasticTasks({ connectionId }: ServerToolProps): JSX.Element {
  const confirmDanger = useConfirmModalStore((s) => s.danger);
  const openDialog = useElasticDialogStore((s) => s.open);
  const run = useElasticRun(connectionId);
  const running = useElasticGet<TaskList>(connectionId, '/_tasks?detailed=true', { refetchInterval: 3000 });
  const pending = useElasticGet<{ tasks: PendingTask[] }>(connectionId, '/_cluster/pending_tasks', {
    refetchInterval: 3000
  });

  const tasks = Object.values(running.data?.nodes ?? {})
    .flatMap((node) => Object.entries(node.tasks).map(([id, task]) => ({ ...task, id, node: node.name ?? '' })))
    // The list request reports itself; a child task belongs to the row of its parent.
    .filter((t) => !t.action.startsWith('cluster:monitor/tasks/lists') && !t.parent_task_id)
    .sort((a, b) => b.running_time_in_nanos - a.running_time_in_nanos);

  const cancel = (id: string): void =>
    confirmDanger(
      locales.es_cancel_task,
      locales.es_cancel_task_confirm.replace('{id}', id),
      () => void run('POST', `/_tasks/${encodeURIComponent(id)}/_cancel`, undefined, true),
      undefined,
      locales.es_cancel_task
    );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-tasks'>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant='subtitle2' sx={{ flex: 1 }}>
          {locales.es_running_tasks}
        </Typography>
        <Button
          variant='outlined'
          startIcon={<CustomIcon type='copy' size='xs' />}
          onClick={(): void => openDialog({ kind: 'copy', connectionId, index: '' })}
        >
          {locales.es_copy_index}
        </Button>
      </Box>
      {running.isError ? (
        <ElasticFailure error={running.error} />
      ) : (
        <ServerGrid
          loading={running.isPending}
          empty={locales.es_no_tasks}
          headers={[
            locales.es_task,
            locales.es_description,
            locales.server_running_for,
            locales.es_progress,
            locales.es_node
          ]}
          values={tasks.map((t) => [
            t.action,
            t.description ?? '',
            `${(t.running_time_in_nanos / 1e9).toFixed(1)} s`,
            taskProgress(t),
            t.node
          ])}
          action={(_row, index) => {
            const task = tasks[index];
            return (
              task?.cancellable && (
                <ServerRowActions
                  actions={[{ label: locales.es_cancel_task, danger: true, run: () => cancel(task.id) }]}
                />
              )
            );
          }}
        />
      )}
      <Typography variant='subtitle2'>{locales.es_pending_tasks}</Typography>
      {pending.isError ? (
        <ElasticFailure error={pending.error} />
      ) : (
        <ServerGrid
          loading={pending.isPending}
          empty={locales.es_no_pending_tasks}
          headers={[locales.es_priority, locales.es_description, locales.es_waiting]}
          values={(pending.data?.tasks ?? []).map((t) => [t.priority, t.source, `${t.time_in_queue_millis} ms`])}
        />
      )}
    </Box>
  );
}
