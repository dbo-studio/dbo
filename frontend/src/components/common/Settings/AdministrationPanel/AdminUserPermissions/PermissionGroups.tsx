import api from '@/api';
import type { PermissionDef, UserPermissions } from '@/api/auth/types';
import { permissionGroupLabel, permissionHint, permissionLabel } from '@/core/auth/permissionText';
import locales from '@/locales';
import { Box, Switch, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { InputHTMLAttributes, JSX } from 'react';
import { SettingGroup } from '../../SettingGroup/SettingGroup';
import { SettingRow } from '../../SettingRow/SettingRow';

/** The backend's permission list; it does not change while the app runs. */
export function usePermissionCatalog(): PermissionDef[] | undefined {
  return useQuery({ queryKey: ['admin-permissions'], queryFn: api.adminUsers.listPermissions, staleTime: Infinity })
    .data;
}

export const grantedCount = (catalog: PermissionDef[], value: UserPermissions): number =>
  catalog.filter((def) => value[def.key]).length;

type Props = {
  value: UserPermissions;
  onChange: (next: UserPermissions) => void;
};

/** Permissions sorted into their groups (Connections, Data, AI, Backup, Boards), built from the backend's list. */
export default function PermissionGroups({ value, onChange }: Props): JSX.Element {
  const catalog = usePermissionCatalog();

  if (!catalog) {
    return (
      <Typography variant='caption' color='textText'>
        {locales.admin_permissions_loading}
      </Typography>
    );
  }

  const groups = [...new Set(catalog.map((def) => def.group))];

  return (
    <>
      {groups.map((group) => (
        <Box key={group} data-testid={`admin-user-perm-group-${group}`}>
          <SettingGroup title={permissionGroupLabel(group)}>
            {catalog
              .filter((def) => def.group === group)
              .map((def) => (
                <SettingRow
                  key={def.key}
                  label={permissionLabel(def.key)}
                  description={permissionHint(def.key)}
                  control={
                    <Switch
                      checked={Boolean(value[def.key])}
                      slotProps={{
                        input: {
                          'aria-label': permissionLabel(def.key),
                          'data-testid': `admin-user-perm-${def.key.replace('.', '-')}`
                        } as InputHTMLAttributes<HTMLInputElement>
                      }}
                      onChange={(_, checked): void => onChange({ ...value, [def.key]: checked })}
                    />
                  }
                />
              ))}
          </SettingGroup>
        </Box>
      ))}
    </>
  );
}
