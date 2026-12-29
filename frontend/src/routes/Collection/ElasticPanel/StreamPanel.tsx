import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { useElasticGet, useElasticRun } from '@/hooks/useElastic';
import Facts from '@/components/common/ServerPanel/Facts';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { Box, Button, Typography } from '@mui/material';
import type { JSX } from 'react';
import type { ElasticPanelProps } from './elasticPanelTypes';

type Stream = {
  name: string;
  timestamp_field: { name: string };
  indices: { index_name: string; index_uuid: string }[];
  generation: number;
  status: string;
  template?: string;
  ilm_policy?: string;
};

/** A data stream's backing indices, oldest first. The last one takes the writes; rollover starts a new one. */
export default function StreamPanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const confirm = useConfirmModalStore((s) => s.warning);
  const run = useElasticRun(connectionId);
  const path = elasticIndexPath(containerId);
  const list = useElasticGet<{ data_streams: Stream[] }>(connectionId, `/_data_stream/${path}`);
  if (list.isError) return <ElasticFailure error={list.error} />;

  const stream = list.data?.data_streams[0];
  if (!stream) return <Typography color='text.secondary'>{locales.loading}</Typography>;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-stream'>
      <Button
        variant='outlined'
        sx={{ alignSelf: 'flex-start' }}
        onClick={(): void =>
          confirm(
            locales.es_rollover,
            locales.es_rollover_confirm.replace('{name}', containerId),
            () => void run('POST', `/${path}/_rollover`, undefined, true),
            undefined,
            locales.es_rollover
          )
        }
      >
        {locales.es_rollover}
      </Button>
      <Facts
        rows={[
          [locales.es_health, stream.status.toLowerCase()],
          [locales.es_generation, String(stream.generation)],
          [locales.es_time_field, stream.timestamp_field.name],
          [locales.es_template, stream.template ?? ''],
          [locales.es_ilm, stream.ilm_policy ?? '']
        ]}
      />
      <ServerGrid
        headers={[locales.es_backing_index, locales.es_write_index]}
        values={stream.indices.map((i, n) => [i.index_name, n === stream.indices.length - 1 ? locales.yes : ''])}
      />
    </Box>
  );
}
