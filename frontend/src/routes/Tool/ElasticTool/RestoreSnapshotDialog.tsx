import FieldInput from '@/components/base/FieldInput/FieldInput';
import locales from '@/locales';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { type JSX, useState } from 'react';
import { useElasticRun } from '@/hooks/useElastic';

type Props = { connectionId: number; path: string; name: string; indices: string[]; onClose: () => void };

/** Restores chosen indices, under a new name by default so nothing that exists is touched. */
export default function RestoreSnapshotDialog({ connectionId, path, name, indices, onClose }: Props): JSX.Element {
  const run = useElasticRun(connectionId, locales.es_restore_started);
  const [names, setNames] = useState(indices.filter((i) => !i.startsWith('.')).join(','));
  const [prefix, setPrefix] = useState('restored-');
  const [typed, setTyped] = useState('');

  const restore = async (): Promise<void> => {
    const done = await run(
      'POST',
      `${path}/_restore`,
      {
        indices: names,
        include_global_state: false,
        ...(prefix ? { rename_pattern: '(.+)', rename_replacement: `${prefix}$1` } : {})
      },
      true
    );
    if (!done) return;
    onClose();
    await useTreeStore.getState().reloadTree(false);
  };

  const field = (label: string, value: string, set: (v: string) => void, aria: string): JSX.Element => (
    <FieldInput
      fullWidth
      label={label}
      value={value}
      onChange={(e): void => set(e.target.value)}
      inputProps={{ 'aria-label': aria }}
    />
  );

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth='sm' data-testid='es-restore'>
      <DialogTitle>{`${locales.es_restore}: ${name}`}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {field(locales.es_restore_indices, names, setNames, 'es-restore-indices')}
        {field(locales.es_restore_prefix, prefix, setPrefix, 'es-restore-prefix')}
        <Alert severity='warning'>{prefix ? locales.es_restore_hint : locales.es_restore_replace_hint}</Alert>
        {field(locales.es_restore_confirm.replace('{name}', name), typed, setTyped, 'es-restore-confirm')}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{locales.cancel}</Button>
        <Button
          color='error'
          variant='contained'
          disabled={typed !== name || !names.trim()}
          onClick={(): void => void restore()}
        >
          {locales.es_restore}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
