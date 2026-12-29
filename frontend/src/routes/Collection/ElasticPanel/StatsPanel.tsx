import { formatBytes } from '@/core/utils/formatBytes';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { useElasticGet } from '@/hooks/useElastic';
import Facts from '@/components/common/ServerPanel/Facts';
import { Box, Typography } from '@mui/material';
import type { JSX } from 'react';
import type { ElasticPanelProps } from './elasticPanelTypes';

type Part = {
  docs: { deleted: number };
  store: { size_in_bytes: number };
  indexing: { index_total: number; index_time_in_millis: number; index_failed: number };
  search: { query_total: number; query_time_in_millis: number; fetch_total: number };
  merges: { total: number; current: number };
  refresh: { total: number };
  segments: { count: number };
  query_cache?: { memory_size_in_bytes: number };
  fielddata?: { memory_size_in_bytes: number };
};
type Stats = { _shards: { total: number; successful: number }; _all: { primaries: Part; total: Part } };

const average = (ms: number, count: number): string => (count ? `${(ms / count).toFixed(2)} ms` : '–');

export default function StatsPanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const stats = useElasticGet<Stats>(connectionId, `/${elasticIndexPath(containerId)}/_stats`, {
    refetchInterval: 5000
  });
  // _stats counts every nested object as a document of its own; _count gives the number the user knows.
  const docs = useElasticGet<{ count: number }>(connectionId, `/${elasticIndexPath(containerId)}/_count`, {
    refetchInterval: 5000
  });
  if (stats.isError) return <ElasticFailure error={stats.error} />;
  if (!stats.data) return <Typography color='text.secondary'>{locales.loading}</Typography>;

  const { primaries, total } = stats.data._all;
  const count = (n: number): string => n.toLocaleString();

  return (
    <Box data-testid='es-stats'>
      <Facts
        rows={[
          [locales.nosql_stats_documents, docs.data ? count(docs.data.count) : '–'],
          [locales.es_docs_deleted, count(primaries.docs.deleted)],
          [locales.es_size_primary, formatBytes(primaries.store.size_in_bytes)],
          [locales.es_size_total, formatBytes(total.store.size_in_bytes)],
          [locales.es_shards, `${stats.data._shards.successful} / ${stats.data._shards.total}`],
          [locales.es_segments, count(total.segments.count)],
          [
            locales.es_indexing,
            `${count(total.indexing.index_total)} · ${average(total.indexing.index_time_in_millis, total.indexing.index_total)}`
          ],
          [locales.es_indexing_failed, count(total.indexing.index_failed)],
          [
            locales.es_searches,
            `${count(total.search.query_total)} · ${average(total.search.query_time_in_millis, total.search.query_total)}`
          ],
          [locales.es_merges, `${count(total.merges.total)} (${count(total.merges.current)} ${locales.es_now})`],
          [
            locales.es_caches,
            formatBytes((total.query_cache?.memory_size_in_bytes ?? 0) + (total.fielddata?.memory_size_in_bytes ?? 0))
          ]
        ]}
      />
    </Box>
  );
}
