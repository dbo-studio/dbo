import EmptyState from '@/components/base/EmptyState/EmptyState';
import ListSkeleton from '@/components/base/ListSkeleton/ListSkeleton';
import locales from '@/locales';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import type { JSX } from 'react';
import { SettingRow } from '../../SettingRow/SettingRow';
import { useAdminShares } from '../hooks/useAdminShares';

/** Who can reach each shared connection. */
export default function AdminConnectionShares(): JSX.Element {
  const { shares, isLoading, pending, revoke } = useAdminShares();

  if (isLoading) return <ListSkeleton rows={4} />;

  if (shares.length === 0) {
    return <EmptyState title={locales.admin_shares_empty} description={locales.admin_shares_empty_hint} />;
  }

  return (
    <Box data-testid='admin-shares-list'>
      <Typography color='textText' variant='caption' component='p' sx={{ mb: 2 }}>
        {locales.admin_shares_hint}
      </Typography>
      {shares.map((share) => (
        <Box key={share.connectionId} component='section' aria-label={share.connectionName} sx={{ mb: 3 }}>
          <Stack direction='row' spacing={1} sx={{ alignItems: 'center', mb: 0.5 }}>
            <Typography color='textTitle' variant='subtitle2' component='h3' noWrap sx={{ fontWeight: 600 }}>
              {share.connectionName}
            </Typography>
            <Typography color='textSecondary' variant='caption' noWrap>
              {locales.admin_owned_by.replace('{email}', share.ownerEmail)}
            </Typography>
            {share.passwordShared ? <Chip color='warning' label={locales.share_password_on} /> : null}
          </Stack>
          {share.members.map((member) => (
            <Box key={member.userId} data-testid={`admin-share-row-${share.connectionName}-${member.email}`}>
              <SettingRow
                label={member.email}
                description={member.role === 'editor' ? locales.share_role_editor : locales.share_role_viewer}
                control={
                  <Button
                    color='error'
                    disabled={pending}
                    data-testid={`admin-share-revoke-${share.connectionName}-${member.email}`}
                    onClick={(): void => revoke(share.connectionId, member.userId)}
                  >
                    {locales.share_revoke}
                  </Button>
                }
              />
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  );
}
