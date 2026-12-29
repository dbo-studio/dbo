import type { AdminUserType } from '@/api/adminUsers/types';
import locales from '@/locales';
import { Chip, Stack } from '@mui/material';
import type { JSX } from 'react';

/** What is out of the ordinary about an account; a plain active user has no badge. */
export default function AdminUserBadges({ user }: { user: AdminUserType }): JSX.Element {
  return (
    <Stack direction='row' spacing={0.5} sx={{ flexShrink: 0 }}>
      {user.disabledAt ? <Chip label={locales.admin_disabled} /> : null}
      {user.mustChangePassword && !user.disabledAt ? <Chip color='warning' label={locales.admin_must_change} /> : null}
      {user.totpEnabled ? <Chip color='success' label={locales.admin_2fa} /> : null}
    </Stack>
  );
}
