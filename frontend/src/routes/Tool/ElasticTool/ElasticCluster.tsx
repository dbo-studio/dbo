import FieldInput from '@/components/base/FieldInput/FieldInput';
import Segmented from '@/components/base/Segmented/Segmented';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import { formatBytes } from '@/core/utils/formatBytes';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { Alert, Box, Button, Chip, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import Facts from '@/components/common/ServerPanel/Facts';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import ServerRowActions from '@/components/common/ServerPanel/ServerRowActions';
import { ServerFormStyled } from '@/components/common/ServerPanel/ServerPanel.styled';
import { pickServerOption, type ServerToolProps } from '@/components/common/ServerPanel/serverPanelShared';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { useElasticGet, useElasticRun } from '@/hooks/useElastic';

type Health = {
  cluster_name: string;
  status: 'green' | 'yellow' | 'red';
  number_of_nodes: number;
  number_of_data_nodes: number;
  active_primary_shards: number;
  active_shards: number;
  relocating_shards: number;
  initializing_shards: number;
  unassigned_shards: number;
  number_of_pending_tasks: number;
};
type CatRow = Record<string, string | null>;

const REFRESH = 5000;
const HEALTH_COLOR = { green: 'success', yellow: 'warning', red: 'error' } as const;
const SHARDS = '/_cat/shards?format=json&bytes=b&h=index,shard,prirep,state,docs,store,node,unassigned.reason';

/** `_cat` answers sizes as text; null is a shard that is not on any node. */
const bytes = (value: string | null): string => (value ? formatBytes(Number(value)) : '');

function HealthPanel({ connectionId }: ServerToolProps): JSX.Element {
  const health = useElasticGet<Health>(connectionId, '/_cluster/health', { refetchInterval: REFRESH });
  const troubled = health.data !== undefined && health.data.status !== 'green';
  const indices = useElasticGet<CatRow[]>(connectionId, '/_cat/indices?format=json&h=index,health,status,pri,rep', {
    refetchInterval: REFRESH,
    enabled: troubled
  });
  const shards = useElasticGet<CatRow[]>(connectionId, SHARDS, { refetchInterval: REFRESH, enabled: troubled });

  if (health.isError) return <ElasticFailure error={health.error} />;
  if (!health.data) return <Typography color='text.secondary'>{locales.loading}</Typography>;

  const h = health.data;
  const unassigned = (shards.data ?? []).filter((s) => s.state === 'UNASSIGNED');
  const reasonOf = (index: string | null): string => {
    const mine = unassigned.filter((s) => s.index === index);
    const primaries = mine.filter((s) => s.prirep === 'p').length;
    const why = [...new Set(mine.map((s) => s['unassigned.reason']).filter(Boolean))].join(', ');
    const what = primaries
      ? locales.es_reason_primary.replace('{n}', String(primaries))
      : locales.es_reason_replica.replace('{n}', String(mine.length));
    return why ? `${what} (${why})` : what;
  };
  const bad = (indices.data ?? [])
    .filter((i) => i.health === 'red' || i.health === 'yellow')
    .sort((a, b) => Number(b.health === 'red') - Number(a.health === 'red'));

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Chip label={h.status} color={HEALTH_COLOR[h.status]} data-testid='es-health' />
        <Typography variant='subtitle1'>{h.cluster_name}</Typography>
      </Box>
      {troubled && (
        <Alert severity={h.status === 'red' ? 'error' : 'warning'} data-testid='es-health-reason'>
          {(h.status === 'red' ? locales.es_health_red : locales.es_health_yellow).replace(
            '{n}',
            String(h.unassigned_shards)
          )}
        </Alert>
      )}
      {(indices.isError || shards.isError) && <ElasticFailure error={indices.error ?? shards.error} />}
      {bad.length > 0 && (
        <Box data-testid='es-bad-indices'>
          <ServerGrid
            headers={[locales.es_index, locales.es_health, locales.es_reason]}
            values={bad.map((i) => [i.index, i.health, reasonOf(i.index)])}
          />
        </Box>
      )}
      <Facts
        rows={[
          [locales.es_nodes, `${h.number_of_nodes} (${h.number_of_data_nodes} ${locales.es_data_nodes})`],
          [locales.es_shards_active, `${h.active_shards} (${h.active_primary_shards} ${locales.es_primary})`],
          [locales.es_shards_moving, String(h.relocating_shards + h.initializing_shards)],
          [locales.es_shards_unassigned, String(h.unassigned_shards)],
          [locales.es_pending_tasks, String(h.number_of_pending_tasks)]
        ]}
      />
    </Box>
  );
}

function NodesPanel({ connectionId }: ServerToolProps): JSX.Element {
  const nodes = useElasticGet<CatRow[]>(
    connectionId,
    '/_cat/nodes?format=json&h=name,ip,version,node.role,master,heap.percent,ram.percent,cpu,load_1m,disk.used_percent',
    { refetchInterval: REFRESH }
  );
  if (nodes.isError) return <ElasticFailure error={nodes.error} />;

  const percent = (v: string | null): string => (v ? `${v}%` : '');
  return (
    <ServerGrid
      loading={nodes.isPending}
      headers={[
        locales.name,
        locales.es_address,
        locales.server_version,
        locales.es_roles,
        locales.es_master,
        locales.es_heap,
        locales.es_memory,
        'CPU',
        locales.es_load,
        locales.es_disk
      ]}
      values={(nodes.data ?? []).map((n) => [
        n.name,
        n.ip,
        n.version,
        n['node.role'],
        n.master === '*' ? locales.yes : '',
        percent(n['heap.percent']),
        percent(n['ram.percent']),
        percent(n.cpu),
        n.load_1m,
        percent(n['disk.used_percent'])
      ])}
    />
  );
}

/** Shown at most, so a cluster with a hundred thousand shards does not freeze the page. */
const MAX_SHARDS = 1000;

function ShardsPanel({ connectionId }: ServerToolProps): JSX.Element {
  const confirmDanger = useConfirmModalStore((s) => s.danger);
  const run = useElasticRun(connectionId);
  const [text, setText] = useState('');
  const [state, setState] = useState('ALL');
  const [moving, setMoving] = useState<CatRow | null>(null);
  const [target, setTarget] = useState('');
  const shards = useElasticGet<CatRow[]>(connectionId, SHARDS, { refetchInterval: REFRESH });
  const nodes = useElasticGet<CatRow[]>(connectionId, '/_cat/nodes?format=json&h=name');

  if (shards.isError) return <ElasticFailure error={shards.error} />;

  const matching = (shards.data ?? []).filter(
    (s) => (state === 'ALL' || s.state === state) && (!text || `${s.index} ${s.node ?? ''}`.includes(text.trim()))
  );
  const rows = matching.slice(0, MAX_SHARDS);

  const retry = (): void =>
    confirmDanger(
      locales.es_retry_failed,
      locales.es_retry_failed_confirm,
      () => void run('POST', '/_cluster/reroute?retry_failed=true', undefined, true),
      undefined,
      locales.es_retry_failed
    );

  const move = async (): Promise<void> => {
    if (!moving) return;
    const command = { index: moving.index, shard: Number(moving.shard), from_node: moving.node, to_node: target };
    // The dialog already named the shard and both nodes, which is the confirmation.
    if (await run('POST', '/_cluster/reroute', { commands: [{ move: command }] }, true)) setMoving(null);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <ServerFormStyled sx={{ maxWidth: 720 }}>
        <FieldInput
          fullWidth
          margin='none'
          label={locales.es_filter_shards}
          value={text}
          onChange={(e): void => setText(e.target.value)}
          inputProps={{ 'aria-label': 'es-shard-filter' }}
        />
        <SelectInput
          label={locales.es_state}
          testId='es-shard-state'
          value={state}
          options={['ALL', 'STARTED', 'UNASSIGNED', 'INITIALIZING', 'RELOCATING'].map((v) => ({
            value: v,
            label: v === 'ALL' ? locales.es_all : v
          }))}
          onChange={(o): void => setState(pickServerOption(o))}
        />
        <Button color='warning' onClick={retry}>
          {locales.es_retry_failed}
        </Button>
      </ServerFormStyled>
      {moving && (
        <ServerFormStyled sx={{ maxWidth: 720 }} data-testid='es-move-shard'>
          <SelectInput
            label={locales.es_move_to
              .replace('{shard}', `${moving.index}[${moving.shard}]`)
              .replace('{node}', moving.node ?? '')}
            value={target}
            options={(nodes.data ?? [])
              .filter((n) => n.name !== moving.node)
              .map((n) => ({ value: n.name, label: n.name ?? '' }))}
            onChange={(o): void => setTarget(pickServerOption(o))}
          />
          <Button color='error' variant='contained' disabled={!target} onClick={(): void => void move()}>
            {locales.es_move}
          </Button>
          <Button onClick={(): void => setMoving(null)}>{locales.cancel}</Button>
        </ServerFormStyled>
      )}
      <ServerGrid
        loading={shards.isPending}
        empty={locales.es_no_shards}
        headers={[
          locales.es_index,
          locales.es_shard,
          locales.es_kind,
          locales.es_state,
          locales.es_docs,
          locales.server_size,
          locales.es_node,
          locales.es_reason
        ]}
        values={rows.map((s) => [
          s.index,
          s.shard,
          s.prirep === 'p' ? locales.es_primary : locales.es_replica,
          s.state,
          s.docs ?? '',
          bytes(s.store),
          s.node ?? '',
          s['unassigned.reason'] ?? ''
        ])}
        action={
          (nodes.data ?? []).length < 2
            ? undefined
            : (_row, index) => {
                const shard = rows[index];
                const canMove = shard?.state === 'STARTED';
                return (
                  <ServerRowActions
                    actions={
                      canMove
                        ? [
                            {
                              label: locales.es_move,
                              run: () => {
                                setTarget('');
                                setMoving(shard);
                              }
                            }
                          ]
                        : []
                    }
                  />
                );
              }
        }
      />
      {matching.length > MAX_SHARDS && (
        <Typography variant='caption' color='text.secondary'>
          {locales.es_shards_cut.replace('{n}', String(MAX_SHARDS)).replace('{total}', String(matching.length))}
        </Typography>
      )}
    </Box>
  );
}

const PANELS = { health: HealthPanel, nodes: NodesPanel, shards: ShardsPanel };

export default function ElasticCluster({ connectionId }: ServerToolProps): JSX.Element {
  const [tab, setTab] = useState<keyof typeof PANELS>('health');
  const Panel = PANELS[tab];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-cluster'>
      <Segmented
        value={tab}
        onChange={setTab}
        testId='es-cluster-tabs'
        options={[
          { value: 'health', label: locales.es_health },
          { value: 'nodes', label: locales.es_nodes },
          { value: 'shards', label: locales.es_shards }
        ]}
      />
      <Panel connectionId={connectionId} />
    </Box>
  );
}
