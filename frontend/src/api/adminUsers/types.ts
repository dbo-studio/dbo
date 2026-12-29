import type { UserPermissions } from '@/api/auth/types';

export type AdminUserType = {
  id: string;
  email: string;
  role: string;
  permissions: UserPermissions;
  mustChangePassword: boolean;
  totpEnabled?: boolean;
  disabledAt?: string | null;
  createdAt: string;
};

export type AdminUserUpdate = {
  role?: string;
  permissions?: UserPermissions;
  disabled?: boolean;
  password?: string;
  totpDisabled?: boolean;
};
