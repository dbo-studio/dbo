import { useSelectedTab } from '@/hooks';
import locales from '@/locales';
import type { CollectionPanel, CollectionTabType } from '@/types/Tab';
import { Box, Typography } from '@mui/material';
import type { ComponentType, JSX } from 'react';
import AggregatePanel from './AggregatePanel';
import AliasesPanel from './ElasticPanel/AliasesPanel';
import ElasticAggregatePanel from './ElasticPanel/ElasticAggregatePanel';
import MappingPanel from './ElasticPanel/MappingPanel';
import QueryToolsPanel from './ElasticPanel/QueryToolsPanel';
import SettingsPanel from './ElasticPanel/SettingsPanel';
import StatsPanel from './ElasticPanel/StatsPanel';
import StreamPanel from './ElasticPanel/StreamPanel';
import SchemaPanel from './SchemaPanel';

type PanelProps = { connectionId: number; containerId: string };

const PANELS: Record<CollectionPanel, { title: string; Panel: ComponentType<PanelProps> }> = {
  schema: { title: locales.nosql_schema, Panel: SchemaPanel },
  aggregate: { title: locales.nosql_aggregate, Panel: AggregatePanel },
  'es-mapping': { title: locales.es_mapping, Panel: MappingPanel },
  'es-settings': { title: locales.es_settings, Panel: SettingsPanel },
  'es-aliases': { title: locales.es_aliases, Panel: AliasesPanel },
  'es-stats': { title: locales.es_stats, Panel: StatsPanel },
  'es-stream': { title: locales.es_data_stream, Panel: StreamPanel },
  'es-aggregate': { title: locales.nosql_aggregate, Panel: ElasticAggregatePanel },
  'es-query': { title: locales.es_query_tools, Panel: QueryToolsPanel }
};

/** A collection's own page (Schema, Aggregate, an index's Mapping, ...), opened as a tab from the tree. */
export default function Collection(): JSX.Element {
  const tab = useSelectedTab<CollectionTabType>();
  const connectionId = Number(tab?.connectionId);
  const containerId = tab?.containerId ?? '';
  if (!tab) return <></>;

  const { title, Panel } = PANELS[tab.panel];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }} data-testid='collection-tab'>
      <Box sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
        <Typography variant='h6'>{title}</Typography>
        <Typography variant='caption' color='text.secondary'>
          {containerId}
        </Typography>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 2 }}>
        <Panel key={tab.id} connectionId={connectionId} containerId={containerId} />
      </Box>
    </Box>
  );
}
