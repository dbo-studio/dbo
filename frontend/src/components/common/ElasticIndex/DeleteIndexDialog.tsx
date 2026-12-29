import FieldInput from '@/components/base/FieldInput/FieldInput';
import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { useElasticRun } from '@/hooks/useElastic';
import { useTabStore } from '@/store/tabStore/tab.store';
import { matchConnectionId } from '@/store/tabStore/connectionId';
import { useTreeStore } from '@/store/treeStore/tree.store';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { type JSX, useState } from 'react';

type Props = { connectionId: number; index: string; onClose: () => void };

/** Deletes one index after its name is typed. */
export default function DeleteIndexDialog({ connectionId, index, onClose }: Props): JSX.Element {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const run = useElasticRun(connectionId);

  const remove = async (): Promise<void> => {
    setBusy(true);
    const done = await run('DELETE', `/${elasticIndexPath(index)}`, undefined, true);
    setBusy(false);
    if (!done) return;

    onClose();
    const { tabs, removeTab } = useTabStore.getState();
    tabs
      .filter(
        (tab) =>
          matchConnectionId(tab.connectionId, connectionId) &&
          (tab.nodeId === index || ('containerId' in tab && tab.containerId === index))
      )
      .forEach((tab) => removeTab(tab.id));
    useTreeStore.getState().unpinNodes([index], connectionId);
    await useTreeStore.getState().reloadTree(false);
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth='xs' data-testid='es-delete-index'>
      <DialogTitle>{locales.es_delete_index}</DialogTitle>
      <DialogContent>
        <Typography sx={{ mb: 1.5 }}>{locales.es_delete_index_confirm.replace('{name}', index)}</Typography>
        <FieldInput
          fullWidth
          autoFocus
          placeholder={index}
          value={typed}
          onChange={(e): void => setTyped(e.target.value)}
          inputProps={{ 'aria-label': 'confirm-index-name' }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{locales.cancel}</Button>
        <Button
          color='error'
          variant='contained'
          disabled={typed !== index || busy}
          onClick={(): void => void remove()}
        >
          {locales.es_delete_index}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
