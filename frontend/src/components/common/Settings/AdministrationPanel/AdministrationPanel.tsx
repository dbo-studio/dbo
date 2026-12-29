import locales from '@/locales';
import type { JSX } from 'react';
import SettingsTabs from '../SettingsTabs/SettingsTabs';
import AdminConnectionShares from './AdminConnectionShares/AdminConnectionShares';
import AdminUsers from './AdminUsers/AdminUsers';
import { useAdminShares } from './hooks/useAdminShares';
import { useAdminUsers } from './hooks/useAdminUsers';

export default function AdministrationPanel(): JSX.Element {
  const { data: users = [] } = useAdminUsers();
  const { shares } = useAdminShares();

  return (
    <SettingsTabs
      tabs={[
        {
          id: 'users',
          label: locales.admin_users,
          count: users.length,
          ids: ['admin.users'],
          content: <AdminUsers />
        },
        {
          id: 'shares',
          label: locales.admin_shares,
          count: shares.length,
          ids: ['admin.shares'],
          content: <AdminConnectionShares />
        }
      ]}
    />
  );
}
