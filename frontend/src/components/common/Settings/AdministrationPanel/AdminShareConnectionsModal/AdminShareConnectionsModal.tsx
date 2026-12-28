import api from '@/api';
import type { AdminUserType } from '@/api/adminUsers/types';
import Modal from '@/components/base/Modal/Modal';
import Search from '@/components/base/Search/Search';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import locales from '@/locales';
import { Box, Button, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { toast } from 'sonner';
import { shareRoleOptions } from '../adminRoleOptions';
import { useAdminShares } from '../hooks/useAdminShares';
import { ShareModalPickerPanelStyled } from './AdminShareConnectionsModal.styled';
import ShareConnectionPickerRow from './ShareConnectionPickerRow';

type Props = { user: AdminUserType; onClose: () => void };

/** Picks connections to share with one user. */
export default function AdminShareConnectionsModal({ user, onClose }: Props): JSX.Element {
  const queryClient = useQueryClient();
  const { shares, isLoading: sharesLoading, invalidate } = useAdminShares();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [role, setRole] = useState('viewer');
  const [passwordShared, setPasswordShared] = useState(false);
  const [search, setSearch] = useState('');

  const { data: catalog = [], isLoading: connectionsLoading } = useQuery({
    queryKey: ['admin-connections'],
    queryFn: api.connection.listAdminConnections
  });

  const createMutation = useMutation({
    mutationFn: async (connectionIds: number[]) => {
      for (const connectionId of connectionIds) {
        await api.connection.createShare(connectionId, { userId: user.id, role, passwordShared });
        // Shared ones leave the list, so a retry after an error starts from the one that failed.
        setSelectedIds((prev) => prev.filter((id) => id !== connectionId));
      }
    },
    onSuccess: () => {
      toast.success(locales.share_success);
      onClose();
    },
    onError: () => toast.error(locales.share_failed),
    onSettled: async () => {
      await invalidate();
      await queryClient.invalidateQueries({ queryKey: ['admin-connections'] });
    }
  });

  const sharedIds = new Set(
    shares.filter((share) => share.members.some((m) => m.userId === user.id)).map((share) => share.connectionId)
  );
  // The server refuses to share a connection with its owner.
  const grantable = catalog.filter((c) => c.ownerId !== user.id && !sharedIds.has(c.id));
  const query = search.trim().toLowerCase();
  const visible = grantable.filter(
    (c) => c.name.toLowerCase().includes(query) || c.ownerEmail.toLowerCase().includes(query)
  );
  const pending = createMutation.isPending;

  const emptyText =
    connectionsLoading || sharesLoading
      ? locales.loading
      : catalog.length === 0
        ? locales.admin_share_no_connections
        : grantable.length === 0
          ? locales.admin_share_all_granted
          : locales.admin_share_no_match;

  return (
    <Modal
      open
      compact
      size='md'
      title={locales.admin_share_connections}
      onClose={onClose}
      footer={
        <>
          {selectedIds.length > 0 ? (
            <Typography variant='caption' color='textText' sx={{ mr: 'auto' }}>
              {locales.admin_share_selected_count.replace('{n}', String(selectedIds.length))}
            </Typography>
          ) : null}
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button
            variant='contained'
            disabled={selectedIds.length === 0 || pending}
            data-testid='admin-share-submit'
            onClick={(): void => createMutation.mutate(selectedIds)}
          >
            {locales.admin_share_grant}
          </Button>
        </>
      }
    >
      <Stack spacing={1.5} data-testid='admin-share-connections-modal'>
        <Typography color='textText' variant='caption'>
          {locales.admin_share_connections_hint.replace('{email}', user.email)}
        </Typography>

        <Stack direction='row' spacing={1} sx={{ alignItems: 'center' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Search value={search} onChange={setSearch} />
          </Box>
          {selectedIds.length > 0 ? (
            <Button disabled={pending} onClick={(): void => setSelectedIds([])}>
              {locales.admin_share_clear_selection}
            </Button>
          ) : (
            <Button
              disabled={pending || visible.length === 0}
              onClick={(): void => setSelectedIds(visible.map((c) => c.id))}
            >
              {locales.admin_share_select_all}
            </Button>
          )}
        </Stack>

        <ShareModalPickerPanelStyled data-testid='admin-share-picker-panel'>
          {visible.length === 0 ? (
            <Typography color='textText' variant='body2' sx={{ p: 1.5 }}>
              {emptyText}
            </Typography>
          ) : (
            visible.map((connection) => (
              <ShareConnectionPickerRow
                key={connection.id}
                connection={connection}
                checked={selectedIds.includes(connection.id)}
                disabled={pending}
                onToggle={(checked): void =>
                  setSelectedIds((prev) =>
                    checked ? [...prev, connection.id] : prev.filter((id) => id !== connection.id)
                  )
                }
              />
            ))
          )}
        </ShareModalPickerPanelStyled>

        <SelectInput
          label={locales.share_role}
          value={role}
          options={shareRoleOptions}
          testId='admin-share-role'
          onChange={(option): void => {
            const next = (option as SelectInputOption | null)?.value;
            if (typeof next === 'string') {
              setRole(next);
            }
          }}
        />
        <Box>
          <FormControlLabel
            control={
              <Checkbox
                data-testid='admin-share-password'
                checked={passwordShared}
                onChange={(e): void => setPasswordShared(e.target.checked)}
                size='small'
              />
            }
            label={locales.share_password}
          />
          {passwordShared ? (
            <Typography color='warning.main' variant='caption' component='p'>
              {locales.share_password_warning}
            </Typography>
          ) : null}
        </Box>
      </Stack>
    </Modal>
  );
}
