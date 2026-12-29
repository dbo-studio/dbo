import type { SelectInputOption } from '@/components/base/SelectInput/types';
import locales from '@/locales';

export const adminRoleOptions: SelectInputOption[] = [
  { label: locales.admin_role_member, value: 'member' },
  { label: locales.admin_role_admin, value: 'admin' }
];

export const shareRoleOptions: SelectInputOption[] = [
  { label: locales.share_role_viewer, value: 'viewer' },
  { label: locales.share_role_editor, value: 'editor' }
];
