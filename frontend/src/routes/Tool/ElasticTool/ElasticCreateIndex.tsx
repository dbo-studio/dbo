import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { Box, Button, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import { ServerFormStyled } from '@/components/common/ServerPanel/ServerPanel.styled';
import { pickServerOption, type ServerToolProps } from '@/components/common/ServerPanel/serverPanelShared';
import { jsonText, readJsonObject, useElasticRun } from '@/hooks/useElastic';

const keywordText = { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } };

const TEMPLATES: Record<string, { label: string; body: object }> = {
  empty: { label: locales.es_template_empty, body: { mappings: { properties: {} } } },
  documents: {
    label: locales.es_template_documents,
    body: {
      mappings: {
        properties: {
          title: keywordText,
          status: { type: 'keyword' },
          price: { type: 'double' },
          created_at: { type: 'date' }
        }
      }
    }
  },
  logs: {
    label: locales.es_template_logs,
    body: {
      settings: { index: { refresh_interval: '5s' } },
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          level: { type: 'keyword' },
          service: { type: 'keyword' },
          message: { type: 'text' }
        }
      }
    }
  }
};

/** Creates an index from a name, shard counts and a JSON body of settings, mappings and aliases. */
export default function ElasticCreateIndex({ connectionId }: ServerToolProps): JSX.Element {
  const run = useElasticRun(connectionId);
  const addBrowseTab = useTabStore((s) => s.addBrowseTab);
  const [name, setName] = useState('');
  const [shards, setShards] = useState('1');
  const [replicas, setReplicas] = useState('1');
  const [template, setTemplate] = useState('empty');
  const [body, setBody] = useState(() => jsonText(TEMPLATES.empty.body));

  const create = async (): Promise<void> => {
    const parsed = readJsonObject(body);
    if (!parsed) return;

    const settings = (parsed.settings ?? {}) as Record<string, unknown>;
    // The two fields are defaults; the JSON wins when it names them too.
    const done = await run('PUT', `/${elasticIndexPath(name.trim())}`, {
      ...parsed,
      settings: { number_of_shards: Number(shards), number_of_replicas: Number(replicas), ...settings }
    });
    if (!done) return;
    await useTreeStore.getState().reloadTree(false);
    addBrowseTab(name.trim(), name.trim());
  };

  const number = (label: string, value: string, set: (v: string) => void, aria: string): JSX.Element => (
    <FieldInput
      margin='none'
      type='number'
      label={label}
      value={value}
      onChange={(e): void => set(e.target.value)}
      inputProps={{ 'aria-label': aria, min: 0 }}
    />
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 900 }} data-testid='es-create-index'>
      <Typography variant='h6'>{locales.es_create_index}</Typography>
      <ServerFormStyled>
        <FieldInput
          autoFocus
          margin='none'
          label={locales.name}
          value={name}
          onChange={(e): void => setName(e.target.value)}
          inputProps={{ 'aria-label': 'es-index-name' }}
        />
        {number(locales.es_shards, shards, setShards, 'es-index-shards')}
        {number(locales.es_replicas, replicas, setReplicas, 'es-index-replicas')}
        <SelectInput
          label={locales.es_start_from}
          testId='es-index-template'
          value={template}
          options={Object.entries(TEMPLATES).map(([value, { label }]) => ({ value, label }))}
          onChange={(o): void => {
            const key = pickServerOption(o);
            setTemplate(key);
            setBody(jsonText(TEMPLATES[key].body));
          }}
        />
      </ServerFormStyled>
      <Typography variant='caption' color='text.secondary'>
        {locales.es_create_index_hint}
      </Typography>
      <Box sx={{ height: 360 }} data-testid='es-index-body'>
        <CodeEditor value={body} onChange={setBody} />
      </Box>
      <Button
        variant='contained'
        sx={{ alignSelf: 'flex-start' }}
        disabled={!name.trim()}
        data-testid='es-index-create'
        onClick={(): void => void create()}
      >
        {locales.es_create_index}
      </Button>
    </Box>
  );
}
