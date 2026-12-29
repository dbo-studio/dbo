import type { AdminUserType } from '@/api/adminUsers/types';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { SectionActionsStyled, SectionHeadStyled } from '@/components/common/BackupPanel/BackupPanel.styled';
import locales from '@/locales';
import { Box, Button, Stack, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import { SettingRow } from '../../../SettingRow/SettingRow';
import AdminShareConnectionsModal from '../../AdminShareConnectionsModal/AdminShareConnectionsModal';
import { shareRoleOptions } from '../../adminRoleOptions';
import { useAdminShares } from '../../hooks/useAdminShares';

/** The connections shared with one user. */
export default function AdminUserShares({ user }: { user: AdminUserType }): JSX.Element {
  const { shares, isLoading, pending, revoke, setRole } = useAdminShares();
  const [grantOpen, setGrantOpen] = useState(false);

  const rows = shares.flatMap((share) => {
    const member = share.members.find((m) => m.userId === user.id);
    return member ? [{ share, role: member.role }] : [];
  });

  return (
    <Box data-testid='admin-user-shares' sx={{ mt: 3 }}>
      <SectionHeadStyled sx={{ mb: 1 }}>
        <Typography color='textTitle' variant='subtitle2' component='h3'>
          {locales.admin_shares}
        </Typography>
        <SectionActionsStyled>
          <Button
            variant='outlined'
            disabled={Boolean(user.disabledAt)}
            data-testid='admin-user-share-connections'
            onClick={(): void => setGrantOpen(true)}
          >
            {locales.admin_share_connections}
          </Button>
        </SectionActionsStyled>
      </SectionHeadStyled>

      {rows.length === 0 ? (
        <Typography color='textText' variant='caption'>
          {isLoading ? locales.loading : locales.admin_share_user_empty}
        </Typography>
      ) : (
        rows.map(({ share, role }) => (
          <SettingRow
            key={share.connectionId}
            label={share.connectionName}
            description={[
              locales.admin_owned_by.replace('{email}', share.ownerEmail),
              ...(share.passwordShared ? [locales.share_password_on] : [])
            ].join(' · ')}
            control={
              <Stack direction='row' spacing={1} data-testid={`admin-share-existing-${share.connectionName}`}>
                <SelectInput
                  value={role}
                  disabled={pending}
                  options={shareRoleOptions}
                  testId={`admin-share-existing-role-${share.connectionName}`}
                  style={{ width: 120 }}
                  onChange={(option): void => {
                    const next = (option as SelectInputOption | null)?.value;
                    if (typeof next === 'string' && next !== role) setRole(share.connectionId, user.id, next);
                  }}
                />
                <Button color='error' disabled={pending} onClick={(): void => revoke(share.connectionId, user.id)}>
                  {locales.share_revoke}
                </Button>
              </Stack>
            }
          />
        ))
      )}

      {grantOpen ? <AdminShareConnectionsModal user={user} onClose={(): void => setGrantOpen(false)} /> : null}
    </Box>
  );
}
