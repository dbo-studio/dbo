import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import { useElasticIndexActions } from '@/components/common/ElasticIndex/useElasticIndexActions';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { jsonText, readJsonObject, useElasticGet, useElasticRun } from '@/hooks/useElastic';
import { Box, Button, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import type { ElasticPanelProps } from './elasticPanelTypes';

type Settings = Record<string, { settings: Record<string, unknown> }>;

/** Set when the index is made; the cluster refuses to change them, so they are shown but not edited. */
const FIXED = new Set([
  'index.uuid',
  'index.version.created',
  'index.version.upgraded',
  'index.creation_date',
  'index.provided_name',
  'index.number_of_shards',
  'index.replication.type',
  'index.resize.source.name',
  'index.resize.source.uuid',
  'index.routing.allocation.initial_recovery._id',
  'index.verified_before_close'
]);

const editable = (all: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(all).filter(([key]) => !FIXED.has(key)));

export default function SettingsPanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const run = useElasticRun(connectionId);
  const actionsOf = useElasticIndexActions(connectionId);
  const path = `/${elasticIndexPath(containerId)}/_settings`;
  const settings = useElasticGet<Settings>(connectionId, `${path}?flat_settings=true`);
  const status = useElasticGet<{ status: string }[]>(
    connectionId,
    `/_cat/indices/${elasticIndexPath(containerId)}?format=json&h=status`
  );
  const [draft, setDraft] = useState<string>();

  const current = Object.values(settings.data ?? {})[0]?.settings ?? {};
  const text = draft ?? jsonText(editable(current));

  const save = async (): Promise<void> => {
    const next = readJsonObject(text);
    if (!next) return;

    const before = editable(current);
    // Only what changed is sent. A removed line goes back to the cluster's default, which is what null means.
    const changed = Object.fromEntries([
      ...Object.entries(next).filter(([key, value]) => JSON.stringify(before[key]) !== JSON.stringify(value)),
      ...Object.keys(before)
        .filter((key) => !(key in next))
        .map((key) => [key, null] as const)
    ]);
    if (Object.keys(changed).length === 0 || (await run('PUT', path, changed))) setDraft(undefined);
  };

  if (settings.isError) return <ElasticFailure error={settings.error} />;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }} data-testid='es-settings'>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {actionsOf(containerId, status.data?.[0]?.status === 'close').map((action) => (
          <Button
            key={action.id}
            variant='outlined'
            color={action.danger ? 'error' : 'primary'}
            data-testid={`es-index-${action.id}`}
            onClick={action.run}
          >
            {action.label}
          </Button>
        ))}
      </Box>
      <Typography variant='caption' color='text.secondary'>
        {locales.es_settings_hint}
      </Typography>
      <Box sx={{ height: 320 }} data-testid='es-settings-editor'>
        <CodeEditor value={text} onChange={setDraft} />
      </Box>
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant='contained' disabled={draft === undefined} onClick={(): void => void save()}>
          {locales.save}
        </Button>
        <Button disabled={draft === undefined} onClick={(): void => setDraft(undefined)}>
          {locales.cancel}
        </Button>
      </Box>
    </Box>
  );
}
