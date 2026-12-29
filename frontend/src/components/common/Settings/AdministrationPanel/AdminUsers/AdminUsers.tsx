import EmptyState from '@/components/base/EmptyState/EmptyState';
import ListRow from '@/components/base/ListRow/ListRow';
import ListSkeleton from '@/components/base/ListSkeleton/ListSkeleton';
import Search from '@/components/base/Search/Search';
import { CardStyled, SectionHeadStyled } from '@/components/common/BackupPanel/BackupPanel.styled';
import locales from '@/locales';
import { useAuthStore } from '@/store/authStore/auth.store';
import { Box, Button } from '@mui/material';
import { type JSX, useState } from 'react';
import AdminCreateUserModal from '../AdminCreateUserModal/AdminCreateUserModal';
import AdminUserDetail from '../AdminUserDetail/AdminUserDetail';
import AdminUserBadges from '../AdminUserDetail/AdminUserBadges/AdminUserBadges';
import { grantedCount, usePermissionCatalog } from '../AdminUserPermissions/PermissionGroups';
import { useAdminShares } from '../hooks/useAdminShares';
import { useAdminUsers } from '../hooks/useAdminUsers';

/** The user list; picking a user (or creating one) opens that user's page in its place. */
export default function AdminUsers(): JSX.Element {
  const selfId = useAuthStore((s) => s.user?.id);
  const { data: users = [], isLoading } = useAdminUsers();
  const { shares } = useAdminShares();
  const catalog = usePermissionCatalog();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>();

  const selected = users.find((user) => user.id === selectedId);
  if (selected) {
    return <AdminUserDetail key={selected.id} user={selected} onBack={(): void => setSelectedId(undefined)} />;
  }

  const query = search.trim().toLowerCase();
  const visible = users.filter((user) => user.email.toLowerCase().includes(query));

  const summary = (user: (typeof users)[number]): string => {
    const shared = shares.filter((share) => share.members.some((member) => member.userId === user.id)).length;
    const parts =
      user.role === 'admin'
        ? [locales.admin_role_admin, locales.admin_permissions_all]
        : [
            locales.admin_role_member,
            ...(catalog
              ? [
                  locales.admin_permissions_summary
                    .replace('{granted}', String(grantedCount(catalog, user.permissions)))
                    .replace('{total}', String(catalog.length))
                ]
              : [])
          ];
    if (shared > 0) parts.push(locales.admin_shared_count.replace('{n}', String(shared)));
    return parts.join(' · ');
  };

  return (
    <>
      <SectionHeadStyled sx={{ mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Search value={search} onChange={setSearch} placeholder={locales.admin_search_users} />
        </Box>
        <Button variant='contained' data-testid='admin-create-open' onClick={(): void => setCreating(true)}>
          {locales.admin_create_user}
        </Button>
      </SectionHeadStyled>

      {isLoading ? (
        <ListSkeleton rows={4} />
      ) : visible.length === 0 ? (
        <EmptyState title={locales.admin_users_no_match} />
      ) : (
        <CardStyled data-testid='admin-users-list'>
          {visible.map((user) => (
            <ListRow
              key={user.id}
              title={user.id === selfId ? `${user.email} (${locales.admin_you})` : user.email}
              subtitle={summary(user)}
              trailing={<AdminUserBadges user={user} />}
              chevron
              testId={`admin-user-row-${user.email}`}
              onClick={(): void => setSelectedId(user.id)}
            />
          ))}
        </CardStyled>
      )}

      {creating ? (
        <AdminCreateUserModal
          onClose={(): void => setCreating(false)}
          onCreated={(user): void => {
            setCreating(false);
            setSelectedId(user.id);
          }}
        />
      ) : null}
    </>
  );
}
