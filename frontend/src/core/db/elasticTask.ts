export type ElasticTask = {
  action: string;
  description?: string;
  running_time_in_nanos: number;
  cancellable: boolean;
  parent_task_id?: string;
  status?: { total?: number; created?: number; updated?: number; deleted?: number; version_conflicts?: number };
};

export const taskDone = ({ status }: ElasticTask): number =>
  (status?.created ?? 0) + (status?.updated ?? 0) + (status?.deleted ?? 0) + (status?.version_conflicts ?? 0);

/** "1,200 / 5,000 (24%)" for a task that counts documents, else nothing. */
export function taskProgress(task: ElasticTask): string {
  const total = task.status?.total ?? 0;
  if (!total) return '';
  const done = taskDone(task);
  return `${done.toLocaleString()} / ${total.toLocaleString()} (${Math.floor((done / total) * 100)}%)`;
}
