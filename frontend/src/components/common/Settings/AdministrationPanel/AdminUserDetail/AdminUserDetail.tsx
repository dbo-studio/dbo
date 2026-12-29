import type { AdminUserType, AdminUserUpdate } from '@/api/adminUsers/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { SectionHeadStyled } from '@/components/common/BackupPanel/BackupPanel.styled';
import locales from '@/locales';
import { useAuthStore } from '@/store/authStore/auth.store';
import { Box, Button, IconButton, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import { SettingGroup } from '../../SettingGroup/SettingGroup';
import { SettingRow } from '../../SettingRow/SettingRow';
import AdminResetPasswordModal from '../AdminResetPasswordModal/AdminResetPasswordModal';
import PermissionGroups from '../AdminUserPermissions/PermissionGroups';
import { adminRoleOptions } from '../adminRoleOptions';
import { useUpdateAdminUser } from '../hooks/useAdminUsers';
import AdminUserBadges from './AdminUserBadges/AdminUserBadges';
import AdminUserShares from './AdminUserShares/AdminUserShares';

type Props = { user: AdminUserType; onBack: () => void };

/** Everything about one user: account, permissions and shared connections. Changes apply at once. */
export default function AdminUserDetail({ user, onBack }: Props): JSX.Element {
  const isSelf = useAuthStore((s) => s.user?.id) === user.id;
  const { mutate, isPending } = useUpdateAdminUser();
  const [resetOpen, setResetOpen] = useState(false);
  const disabled = Boolean(user.disabledAt);

  const update = (payload: AdminUserUpdate): void => mutate({ id: user.id, payload });

  return (
    <Box data-testid='admin-user-detail'>
      <SectionHeadStyled sx={{ mb: 2, flexWrap: 'nowrap' }}>
        {/* Focus also scrolls the page up when it was opened from far down the list. */}
        <IconButton autoFocus aria-label={locales.admin_back_to_users} data-testid='admin-user-back' onClick={onBack}>
          <CustomIcon type='chevronLeft' size='s' />
        </IconButton>
        <Typography color='textTitle' variant='subtitle1' component='h2' noWrap title={user.email}>
          {user.email}
        </Typography>
        <AdminUserBadges user={user} />
      </SectionHeadStyled>

      <SettingGroup title={locales.admin_account}>
        <SettingRow
          label={locales.admin_role}
          description={locales.admin_role_hint}
          control={
            <SelectInput
              value={user.role}
              disabled={isPending}
              options={adminRoleOptions}
              testId='admin-user-role'
              style={{ width: 120 }}
              onChange={(option): void => {
                const next = (option as SelectInputOption | null)?.value;
                if (typeof next === 'string' && next !== user.role) update({ role: next });
              }}
            />
          }
        />
        <SettingRow
          label={locales.admin_password}
          description={user.mustChangePassword ? locales.admin_password_temporary : locales.admin_password_hint}
          control={
            <Button variant='outlined' data-testid='admin-user-reset-password' onClick={(): void => setResetOpen(true)}>
              {locales.admin_reset_password}
            </Button>
          }
        />
        <SettingRow
          label={locales.admin_2fa_label}
          description={
            <Typography color='textText' variant='caption' component='div' data-testid='admin-user-totp'>
              {user.totpEnabled ? locales.admin_on : locales.admin_off}
            </Typography>
          }
          control={
            user.totpEnabled ? (
              <Button
                variant='outlined'
                color='error'
                disabled={isPending}
                data-testid='admin-user-disable-totp'
                onClick={(): void => update({ totpDisabled: true })}
              >
                {locales.admin_disable_totp}
              </Button>
            ) : null
          }
        />
        <SettingRow
          label={locales.admin_access}
          description={
            isSelf ? locales.admin_access_self : disabled ? locales.admin_access_disabled : locales.admin_access_hint
          }
          control={
            <Button
              variant='outlined'
              color={disabled ? 'primary' : 'error'}
              disabled={isSelf || isPending}
              data-testid='admin-user-disable'
              onClick={(): void => update({ disabled: !disabled })}
            >
              {disabled ? locales.admin_enable : locales.admin_disable}
            </Button>
          }
        />
      </SettingGroup>

      <AdminUserShares user={user} />

      <Box data-testid='admin-user-permissions' sx={{ mt: 3 }}>
        <Typography color='textTitle' variant='subtitle2' component='h3' sx={{ mb: 1 }}>
          {locales.admin_permissions}
        </Typography>
        {user.role === 'admin' ? (
          <Typography color='textText' variant='caption'>
            {locales.admin_permissions_admin}
          </Typography>
        ) : (
          <PermissionGroups value={user.permissions} onChange={(permissions): void => update({ permissions })} />
        )}
      </Box>

      {resetOpen ? <AdminResetPasswordModal userId={user.id} onClose={(): void => setResetOpen(false)} /> : null}
    </Box>
  );
}
