import { useElasticDialogStore } from '@/store/elasticDialog/elasticDialog.store';
import type { JSX } from 'react';
import CopyIndexDialog from './CopyIndexDialog';
import DeleteIndexDialog from './DeleteIndexDialog';

/** Hosts the index dialogs opened from the tree or an index's page. */
export default function ElasticIndexDialogs(): JSX.Element | null {
  const dialog = useElasticDialogStore((s) => s.dialog);
  const close = useElasticDialogStore((s) => s.close);
  if (!dialog) return null;

  const props = { connectionId: dialog.connectionId, index: dialog.index, onClose: close };
  return dialog.kind === 'delete' ? <DeleteIndexDialog {...props} /> : <CopyIndexDialog {...props} />;
}
