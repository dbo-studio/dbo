import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import Segmented from '@/components/base/Segmented/Segmented';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { Box, Button } from '@mui/material';
import { type JSX, useState } from 'react';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import ServerRowActions from '@/components/common/ServerPanel/ServerRowActions';
import type { ServerToolProps } from '@/components/common/ServerPanel/serverPanelShared';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { jsonText, readJsonObject, useElasticGet, useElasticRun } from '@/hooks/useElastic';

type Kind = '_index_template' | '_component_template' | '_template';
type Template = { name: string; body: Record<string, unknown> };
type Composable = { index_templates?: { name: string; index_template: Record<string, unknown> }[] };
type Component = { component_templates?: { name: string; component_template: Record<string, unknown> }[] };

const STARTER: Record<Kind, object> = {
  _index_template: { index_patterns: ['logs-app-*'], priority: 100, template: { settings: {}, mappings: {} } },
  _component_template: { template: { settings: {}, mappings: {} } },
  _template: { index_patterns: ['logs-app-*'], order: 0, settings: {}, mappings: {} }
};

/** The three kinds answer in three shapes; this gives every one as a name and the body that PUT takes back. */
function templatesOf(kind: Kind, data: unknown): Template[] {
  if (kind === '_index_template') {
    return ((data as Composable).index_templates ?? []).map((t) => ({ name: t.name, body: t.index_template }));
  }
  if (kind === '_component_template') {
    return ((data as Component).component_templates ?? []).map((t) => ({ name: t.name, body: t.component_template }));
  }
  return Object.entries(data as Record<string, Record<string, unknown>>).map(([name, body]) => ({ name, body }));
}

const uses = ({ body }: Template): string => {
  const list = (body.index_patterns ?? body.composed_of ?? []) as string[];
  return list.join(', ');
};

export default function ElasticTemplates({ connectionId }: ServerToolProps): JSX.Element {
  const confirmDanger = useConfirmModalStore((s) => s.danger);
  const run = useElasticRun(connectionId);
  const [kind, setKind] = useState<Kind>('_index_template');
  const [editing, setEditing] = useState<{ name: string; text: string; isNew: boolean } | null>(null);
  const list = useElasticGet<unknown>(connectionId, `/${kind}`);
  const templates = list.data ? templatesOf(kind, list.data).sort((a, b) => a.name.localeCompare(b.name)) : [];

  const save = async (): Promise<void> => {
    const body = editing && readJsonObject(editing.text);
    if (!body) return;
    if (await run('PUT', `/${kind}/${elasticIndexPath(editing.name.trim())}`, body)) setEditing(null);
  };

  const remove = (name: string): void =>
    confirmDanger(
      locales.es_delete_template,
      locales.es_delete_template_confirm.replace('{name}', name),
      () => void run('DELETE', `/${kind}/${elasticIndexPath(name)}`, undefined, true)
    );

  if (editing) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, height: '100%' }} data-testid='es-template-editor'>
        <FieldInput
          label={locales.name}
          disabled={!editing.isNew}
          value={editing.name}
          onChange={(e): void => setEditing({ ...editing, name: e.target.value })}
          inputProps={{ 'aria-label': 'es-template-name' }}
        />
        <Box sx={{ flex: 1, minHeight: 320 }}>
          <CodeEditor value={editing.text} onChange={(text): void => setEditing({ ...editing, text })} />
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant='contained' disabled={!editing.name.trim()} onClick={(): void => void save()}>
            {locales.save}
          </Button>
          <Button onClick={(): void => setEditing(null)}>{locales.cancel}</Button>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-templates'>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Segmented
          value={kind}
          onChange={setKind}
          testId='es-template-kind'
          options={[
            { value: '_index_template', label: locales.es_templates_index },
            { value: '_component_template', label: locales.es_templates_component },
            { value: '_template', label: locales.es_templates_legacy }
          ]}
        />
        <Box sx={{ flex: 1 }} />
        <Button
          variant='contained'
          onClick={(): void => setEditing({ name: '', text: jsonText(STARTER[kind]), isNew: true })}
        >
          {locales.es_new_template}
        </Button>
      </Box>
      {list.isError ? (
        <ElasticFailure error={list.error} />
      ) : (
        <ServerGrid
          loading={list.isPending}
          empty={locales.es_no_templates}
          headers={[locales.name, locales.es_applies_to]}
          values={templates.map((t) => [t.name, uses(t)])}
          action={(_row, index) => {
            const template = templates[index];
            return (
              template && (
                <ServerRowActions
                  key={template.name}
                  actions={[
                    {
                      label: locales.edit,
                      run: () => setEditing({ name: template.name, text: jsonText(template.body), isNew: false })
                    },
                    { label: locales.delete, danger: true, run: () => remove(template.name) }
                  ]}
                />
              )
            );
          }}
        />
      )}
    </Box>
  );
}
