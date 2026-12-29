import { elasticIndexPath } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { useElasticRun } from '@/hooks/useElastic';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { useElasticDialogStore } from '@/store/elasticDialog/elasticDialog.store';
import { useTreeStore } from '@/store/treeStore/tree.store';

export type ElasticIndexAction = { id: string; label: string; danger?: boolean; run: () => void };

/** What can be done to one index, for the tree's menu and the index's Settings page. */
export function useElasticIndexActions(connectionId: number): (index: string, closed: boolean) => ElasticIndexAction[] {
  const run = useElasticRun(connectionId);
  const confirm = useConfirmModalStore((s) => s.warning);
  const openDialog = useElasticDialogStore((s) => s.open);

  return (index, closed) => {
    const path = `/${elasticIndexPath(index)}`;
    const plain = (id: string, label: string, api: string): ElasticIndexAction => ({
      id,
      label,
      run: (): void => void run('POST', path + api)
    });
    const asked = (id: string, label: string, api: string, question: string, reload = false): ElasticIndexAction => ({
      id,
      label,
      run: (): void =>
        confirm(
          label,
          question.replace('{name}', index),
          () =>
            void run('POST', path + api, undefined, true).then((done) =>
              done && reload ? useTreeStore.getState().reloadTree(false) : undefined
            ),
          undefined,
          label
        )
    });

    return [
      ...(closed
        ? [asked('open', locales.es_open_index, '/_open', locales.es_open_index_confirm, true)]
        : [
            plain('refresh', locales.es_refresh, '/_refresh'),
            plain('flush', locales.es_flush, '/_flush'),
            plain('clear-cache', locales.es_clear_cache, '/_cache/clear'),
            asked(
              'forcemerge',
              locales.es_forcemerge,
              '/_forcemerge?max_num_segments=1',
              locales.es_forcemerge_confirm
            ),
            asked('close', locales.es_close_index, '/_close', locales.es_close_index_confirm, true)
          ]),
      {
        id: 'copy',
        label: locales.es_copy_index,
        run: (): void => openDialog({ kind: 'copy', connectionId, index })
      },
      {
        id: 'delete',
        label: locales.es_delete_index,
        danger: true,
        run: (): void => openDialog({ kind: 'delete', connectionId, index })
      }
    ];
  };
}
