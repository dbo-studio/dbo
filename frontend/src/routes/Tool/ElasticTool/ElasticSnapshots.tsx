import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import { useCurrentConnection } from '@/hooks';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { Box, Button, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import ServerRowActions from '@/components/common/ServerPanel/ServerRowActions';
import { ServerFormStyled } from '@/components/common/ServerPanel/ServerPanel.styled';
import { pickServerOption, type ServerToolProps } from '@/components/common/ServerPanel/serverPanelShared';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import RestoreSnapshotDialog from './RestoreSnapshotDialog';
import { jsonText, readJsonObject, useElasticGet, useElasticRun } from '@/hooks/useElastic';

type Repositories = Record<string, { type: string; settings: Record<string, unknown> }>;
type Snapshot = {
  snapshot: string;
  state: string;
  indices: string[];
  start_time?: string;
  duration_in_millis?: number;
  failures?: unknown[];
};
type Policy = {
  policy: { name: string; schedule: string; repository: string };
  next_execution?: string;
  last_success?: { snapshot_name: string };
  last_failure?: { snapshot_name: string };
};

const time = (iso?: string): string => (iso ? new Date(iso).toLocaleString() : '');

/** Snapshot lifecycle policies. Elasticsearch only: OpenSearch has another API for the same idea. */
function Policies({ connectionId }: ServerToolProps): JSX.Element {
  const run = useElasticRun(connectionId);
  const list = useElasticGet<Record<string, Policy>>(connectionId, '/_slm/policy?human=true');
  const policies = Object.entries(list.data ?? {});

  return (
    <>
      <Typography variant='subtitle2'>{locales.es_slm}</Typography>
      {list.isError ? (
        <ElasticFailure error={list.error} />
      ) : (
        <ServerGrid
          loading={list.isPending}
          empty={locales.es_no_slm}
          headers={[locales.name, locales.es_schedule, locales.es_repository, locales.es_next_run, locales.es_last_run]}
          values={policies.map(([id, p]) => [
            id,
            p.policy.schedule,
            p.policy.repository,
            time(p.next_execution),
            p.last_success?.snapshot_name ?? p.last_failure?.snapshot_name ?? ''
          ])}
          action={(_row, index) => {
            const id = policies[index]?.[0];
            return (
              id && (
                <ServerRowActions
                  actions={[
                    {
                      label: locales.es_run_now,
                      run: () => void run('POST', `/_slm/policy/${elasticIndexPath(id)}/_execute`)
                    }
                  ]}
                />
              )
            );
          }}
        />
      )}
    </>
  );
}

export default function ElasticSnapshots({ connectionId }: ServerToolProps): JSX.Element {
  const isOpenSearch = useCurrentConnection()?.type === 'opensearch';
  const confirmDanger = useConfirmModalStore((s) => s.danger);
  const run = useElasticRun(connectionId);
  const [picked, setPicked] = useState('');
  const [newSnapshot, setNewSnapshot] = useState('');
  const [newRepo, setNewRepo] = useState<{ name: string; text: string } | null>(null);
  const [restoring, setRestoring] = useState<Snapshot | null>(null);

  const repos = useElasticGet<Repositories>(connectionId, '/_snapshot');
  const names = Object.keys(repos.data ?? {});
  const repo = names.includes(picked) ? picked : (names[0] ?? '');
  const path = `/_snapshot/${elasticIndexPath(repo)}`;
  const snapshots = useElasticGet<{ snapshots?: Snapshot[] }>(connectionId, `${path}/_all`, {
    enabled: !!repo,
    refetchInterval: 5000
  });
  const rows = [...(snapshots.data?.snapshots ?? [])].reverse();

  const createRepo = async (): Promise<void> => {
    const body = newRepo && readJsonObject(newRepo.text);
    if (!body) return;
    if (await run('PUT', `/_snapshot/${elasticIndexPath(newRepo.name.trim())}`, body)) {
      setPicked(newRepo.name.trim());
      setNewRepo(null);
    }
  };

  const createSnapshot = async (): Promise<void> => {
    if (await run('PUT', `${path}/${elasticIndexPath(newSnapshot.trim())}?wait_for_completion=false`))
      setNewSnapshot('');
  };

  const removeSnapshot = (name: string): void =>
    confirmDanger(
      locales.es_delete_snapshot,
      locales.es_delete_snapshot_confirm.replace('{name}', name),
      () => void run('DELETE', `${path}/${elasticIndexPath(name)}`, undefined, true)
    );

  if (repos.isError) return <ElasticFailure error={repos.error} />;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-snapshots'>
      <ServerFormStyled sx={{ maxWidth: 900 }}>
        <SelectInput
          label={locales.es_repository}
          testId='es-repository'
          value={repo}
          options={names.map((n) => ({ value: n, label: `${n} (${repos.data?.[n].type ?? ''})` }))}
          onChange={(o): void => setPicked(pickServerOption(o))}
        />
        <Button
          onClick={(): void =>
            setNewRepo({ name: '', text: jsonText({ type: 'fs', settings: { location: '/path/on/every/node' } }) })
          }
        >
          {locales.es_add_repository}
        </Button>
        <FieldInput
          margin='none'
          label={locales.es_new_snapshot}
          value={newSnapshot}
          onChange={(e): void => setNewSnapshot(e.target.value)}
          inputProps={{ 'aria-label': 'es-new-snapshot' }}
        />
        <Button
          variant='contained'
          disabled={!repo || !newSnapshot.trim()}
          onClick={(): void => void createSnapshot()}
          data-testid='es-create-snapshot'
        >
          {locales.es_create_snapshot}
        </Button>
      </ServerFormStyled>

      {newRepo && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxWidth: 700 }} data-testid='es-new-repository'>
          <FieldInput
            label={locales.name}
            value={newRepo.name}
            onChange={(e): void => setNewRepo({ ...newRepo, name: e.target.value })}
            inputProps={{ 'aria-label': 'es-repository-name' }}
          />
          <Box sx={{ height: 160 }}>
            <CodeEditor value={newRepo.text} onChange={(text): void => setNewRepo({ ...newRepo, text })} />
          </Box>
          <Typography variant='caption' color='text.secondary'>
            {locales.es_repository_hint}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button variant='contained' disabled={!newRepo.name.trim()} onClick={(): void => void createRepo()}>
              {locales.es_add_repository}
            </Button>
            <Button onClick={(): void => setNewRepo(null)}>{locales.cancel}</Button>
          </Box>
        </Box>
      )}

      {repo ? (
        snapshots.isError ? (
          <ElasticFailure error={snapshots.error} />
        ) : (
          <ServerGrid
            loading={snapshots.isPending}
            empty={locales.es_no_snapshots}
            headers={[locales.name, locales.es_state, locales.es_indices, locales.es_started, locales.es_failures]}
            values={rows.map((s) => [
              s.snapshot,
              s.state,
              s.indices.length,
              time(s.start_time),
              s.failures?.length ?? 0
            ])}
            action={(_row, index) => {
              const snapshot = rows[index];
              return (
                snapshot && (
                  <ServerRowActions
                    key={snapshot.snapshot}
                    actions={[
                      ...(snapshot.state === 'IN_PROGRESS'
                        ? []
                        : [{ label: locales.es_restore, danger: true, run: () => setRestoring(snapshot) }]),
                      { label: locales.delete, danger: true, run: () => removeSnapshot(snapshot.snapshot) }
                    ]}
                  />
                )
              );
            }}
          />
        )
      ) : (
        !repos.isPending && <Typography color='text.secondary'>{locales.es_no_repositories}</Typography>
      )}

      {!isOpenSearch && <Policies connectionId={connectionId} />}

      {restoring && (
        <RestoreSnapshotDialog
          connectionId={connectionId}
          path={`${path}/${elasticIndexPath(restoring.snapshot)}`}
          name={restoring.snapshot}
          indices={restoring.indices}
          onClose={(): void => setRestoring(null)}
        />
      )}
    </Box>
  );
}
