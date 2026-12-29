import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import Segmented from '@/components/base/Segmented/Segmented';
import api from '@/api';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { jsonText, readJsonObject, useElasticGet, useElasticRun } from '@/hooks/useElastic';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import { Box, Button, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import type { ElasticPanelProps } from './elasticPanelTypes';

const NEW_FIELDS = jsonText({ properties: { new_field: { type: 'keyword' } } });

/** The fields of an index as a list and as JSON, and a way to add new ones. A mapped field's type cannot change. */
export default function MappingPanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const qc = useQueryClient();
  const run = useElasticRun(connectionId);
  const path = `/${elasticIndexPath(containerId)}/_mapping`;
  const [view, setView] = useState<'fields' | 'json' | 'add'>('fields');
  const [search, setSearch] = useState('');
  const [text, setText] = useState(NEW_FIELDS);
  const mapping = useElasticGet<Record<string, unknown>>(connectionId, path);
  const spec = useQuery({
    queryKey: ['nosql', 'describe', connectionId, containerId],
    queryFn: () => api.nosql.describe(connectionId, containerId)
  });
  const fields = (spec.data?.fields ?? []).filter((f) => f.name.toLowerCase().includes(search.trim().toLowerCase()));

  const add = async (): Promise<void> => {
    const body = readJsonObject(text);
    if (!body || !(await run('PUT', path, body))) return;
    await qc.invalidateQueries({ queryKey: ['nosql', 'describe', connectionId, containerId] });
    setText(NEW_FIELDS);
    setView('fields');
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, height: '100%' }} data-testid='es-mapping'>
      <Segmented
        value={view}
        onChange={setView}
        testId='es-mapping-view'
        options={[
          { value: 'fields', label: locales.es_fields },
          { value: 'json', label: 'JSON' },
          { value: 'add', label: locales.es_add_fields }
        ]}
      />
      {view === 'fields' && (
        <>
          <FieldInput
            placeholder={locales.search}
            value={search}
            onChange={(e): void => setSearch(e.target.value)}
            inputProps={{ 'aria-label': 'es-field-search' }}
          />
          <ServerGrid
            loading={spec.isPending}
            empty={locales.es_no_fields}
            headers={[locales.name, locales.nosql_key_type]}
            values={fields.map((f) => [f.name, f.types.join(' | ')])}
          />
        </>
      )}
      {view === 'json' &&
        (mapping.isError ? (
          <ElasticFailure error={mapping.error} />
        ) : (
          <Box sx={{ flex: 1, minHeight: 300 }}>
            <CodeEditor value={jsonText(mapping.data ?? {})} onChange={(): void => {}} editable={false} />
          </Box>
        ))}
      {view === 'add' && (
        <>
          <Typography variant='caption' color='text.secondary'>
            {locales.es_add_fields_hint}
          </Typography>
          <Box sx={{ height: 260 }} data-testid='es-mapping-editor'>
            <CodeEditor value={text} onChange={setText} />
          </Box>
          <Button variant='contained' sx={{ alignSelf: 'flex-start' }} onClick={(): void => void add()}>
            {locales.es_add_fields}
          </Button>
        </>
      )}
    </Box>
  );
}
