import FieldInput from '@/components/base/FieldInput/FieldInput';
import { elasticQueryOf } from '@/core/db/elasticQuery';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import ElasticFailure from '@/components/common/ElasticIndex/ElasticFailure';
import { useElasticGet, useElasticRun } from '@/hooks/useElastic';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import ServerRowActions from '@/components/common/ServerPanel/ServerRowActions';
import { ServerFormStyled } from '@/components/common/ServerPanel/ServerPanel.styled';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { Box, Button, Checkbox, FormControlLabel } from '@mui/material';
import { type JSX, useState } from 'react';
import { toast } from 'sonner';
import type { ElasticPanelProps } from './elasticPanelTypes';

type Alias = { filter?: unknown; is_write_index?: boolean; index_routing?: string };

export default function AliasesPanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const confirm = useConfirmModalStore((s) => s.warning);
  const run = useElasticRun(connectionId);
  const [name, setName] = useState('');
  const [filter, setFilter] = useState('');
  const [write, setWrite] = useState(false);
  const list = useElasticGet<Record<string, { aliases: Record<string, Alias> }>>(
    connectionId,
    `/${elasticIndexPath(containerId)}/_alias`
  );
  const aliases = Object.values(list.data ?? {}).flatMap((index) => Object.entries(index.aliases));

  const change = async (action: object, confirmed?: boolean): Promise<boolean> => {
    const done = await run('POST', '/_aliases', { actions: [action] }, confirmed);
    if (done) await useTreeStore.getState().reloadTree(false);
    return !!done;
  };

  const add = async (): Promise<void> => {
    let query: unknown;
    try {
      query = filter.trim() ? elasticQueryOf(filter) : undefined;
    } catch {
      toast.error(locales.es_invalid_json);
      return;
    }
    const alias = {
      index: containerId,
      alias: name.trim(),
      ...(query ? { filter: query } : {}),
      ...(write ? { is_write_index: true } : {})
    };
    if (await change({ add: alias })) {
      setName('');
      setFilter('');
      setWrite(false);
    }
  };

  const remove = (alias: string): void =>
    confirm(
      locales.es_remove_alias,
      locales.es_remove_alias_confirm.replace('{alias}', alias).replace('{name}', containerId),
      () => void change({ remove: { index: containerId, alias } }, true),
      undefined,
      locales.es_remove_alias
    );

  if (list.isError) return <ElasticFailure error={list.error} />;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-aliases'>
      <ServerFormStyled sx={{ maxWidth: 800 }}>
        <FieldInput
          margin='none'
          label={locales.es_alias}
          value={name}
          onChange={(e): void => setName(e.target.value)}
          inputProps={{ 'aria-label': 'es-alias-name' }}
        />
        <FieldInput
          margin='none'
          label={locales.es_only_matching}
          placeholder='status:active'
          value={filter}
          onChange={(e): void => setFilter(e.target.value)}
          inputProps={{ 'aria-label': 'es-alias-filter' }}
        />
        <FormControlLabel
          control={<Checkbox checked={write} onChange={(e): void => setWrite(e.target.checked)} />}
          label={locales.es_write_index}
        />
        <Button variant='contained' disabled={!name.trim()} onClick={(): void => void add()}>
          {locales.es_add_alias}
        </Button>
      </ServerFormStyled>
      <ServerGrid
        loading={list.isPending}
        empty={locales.es_no_aliases}
        headers={[locales.es_alias, locales.filter, locales.es_write_index]}
        values={aliases.map(([alias, a]) => [
          alias,
          a.filter ? JSON.stringify(a.filter) : '',
          a.is_write_index ? locales.yes : ''
        ])}
        action={(_row, index) => {
          const alias = aliases[index]?.[0];
          return (
            alias && (
              <ServerRowActions
                actions={[{ label: locales.es_remove_alias, danger: true, run: () => remove(alias) }]}
              />
            )
          );
        }}
      />
    </Box>
  );
}
