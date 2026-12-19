import api from '@/api';
import type { ConnectorKind, ConnectorType } from '@/api/backup/types';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { Box, Button, Chip, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { toast } from 'sonner';
import {
  CardRowIconStyled,
  CardRowMainStyled,
  CardRowStyled,
  CardStyled,
  SectionHeadStyled
} from '@/components/common/BackupPanel/BackupPanel.styled';
import ConnectorForm from './ConnectorForm';
import ConnectorIcon from './ConnectorIcon';
import ConnectorTypeTile from './ConnectorTypeTile';
import { CONNECTOR_TYPES, specOf } from './connectorTypes';

type Editing = { connector?: ConnectorType; type?: string } | null;

export default function ConnectorsSection({
  kind,
  title,
  description
}: {
  kind: ConnectorKind;
  title: string;
  description: string;
}): JSX.Element {
  const queryClient = useQueryClient();
  const confirm = useConfirmModalStore((s) => s.danger);
  const queryKey = ['backup-connectors', kind];
  const { data: items = [] } = useQuery({ queryKey, queryFn: () => api.backup.connectors(kind) });
  const [editing, setEditing] = useState<Editing>(null);
  // Something is always open: the first connector, or the new-connector form with the first type selected.
  const active: Editing =
    editing ?? (items[0] ? { connector: items[0] } : { type: CONNECTOR_TYPES.find((t) => t.kind === kind)?.type });

  const refresh = (): void => void queryClient.invalidateQueries({ queryKey });

  const test = async (item: ConnectorType): Promise<void> => {
    try {
      await api.backup.testConnector(kind, item.id);
      toast.success(locales.connector_test_ok);
      refresh();
    } catch {
      /* the api layer already toasted */
    }
  };

  const remove = (item: ConnectorType): void =>
    confirm(locales.delete_action, locales.connector_delete_confirm, () => {
      void api.backup
        .deleteConnector(kind, item.id)
        .then(refresh)
        .catch(() => undefined);
    });

  const form = active ? (
    <ConnectorForm
      key={active.connector?.id ?? 'new'}
      kind={kind}
      connector={active.connector}
      initialType={active.type}
      onClose={() => setEditing(null)}
      onSaved={() => {
        setEditing(null);
        refresh();
      }}
    />
  ) : null;

  const addGrid = (
    <Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1 }}>
        {CONNECTOR_TYPES.filter((t) => t.kind === kind).map((t) => (
          <ConnectorTypeTile
            key={t.type}
            type={t.type}
            label={t.label}
            testId={`connector-quick-${t.type}`}
            onSelect={() => setEditing({ type: t.type })}
          />
        ))}
      </Box>
    </Box>
  );

  return (
    <>
      <SectionHeadStyled sx={{ mb: 2 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography color='textTitle' variant='subtitle2' sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
          <Typography color='textText' variant='body2'>
            {description}
          </Typography>
        </Box>
      </SectionHeadStyled>

      {items.length > 0 && (
        <CardStyled>
          {items.map((item) => {
            const spec = specOf(item.type);

            if (active?.connector?.id === item.id) {
              return (
                <Box key={item.id} sx={{ py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
                  {form}
                </Box>
              );
            }

            return (
              <CardRowStyled key={item.id} data-testid={`connector-${item.id}`}>
                <CardRowIconStyled>
                  <ConnectorIcon type={item.type} />
                </CardRowIconStyled>
                <CardRowMainStyled>
                  <Typography variant='body2' color='textTitle' noWrap>
                    {item.name}
                  </Typography>
                  <Typography variant='caption' color='textSecondary' noWrap component='p'>
                    {spec?.label ?? item.type}
                  </Typography>
                </CardRowMainStyled>
                {!item.enabled && <Chip label={locales.connector_disabled} />}
                <Button onClick={() => void test(item)}>{locales.connector_test}</Button>
                <Button onClick={() => setEditing({ connector: item })}>{locales.connector_edit}</Button>
                <Button color='error' onClick={() => remove(item)}>
                  {locales.delete}
                </Button>
              </CardRowStyled>
            );
          })}
        </CardStyled>
      )}

      {active && !active.connector ? form : addGrid}
    </>
  );
}
