import { api } from '@/core/api';
import type { PermissionDef } from '@/api/auth/types';
import type { AdminUserType, AdminUserUpdate } from './types';

export type { AdminUserType } from './types';

const endpoint = {
  permissions: (): string => '/admin/permissions',
  list: (): string => '/admin/users',
  create: (): string => '/admin/users',
  update: (id: string): string => `/admin/users/${id}`
};

export const listPermissions = async (): Promise<PermissionDef[]> => {
  return (await api.get<{ data: PermissionDef[] }>(endpoint.permissions())).data.data;
};

export const listUsers = async (): Promise<AdminUserType[]> => {
  return (await api.get<{ data: AdminUserType[] }>(endpoint.list())).data.data;
};

export const createUser = async (payload: {
  email: string;
  password: string;
  role: string;
}): Promise<AdminUserType> => {
  return (await api.post<{ data: AdminUserType }>(endpoint.create(), payload)).data.data;
};

export const updateUser = async (id: string, payload: AdminUserUpdate): Promise<AdminUserType> => {
  return (await api.patch<{ data: AdminUserType }>(endpoint.update(id), payload)).data.data;
};
