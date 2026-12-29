import api from '@/api';
import type { AdminUserType, AdminUserUpdate } from '@/api/adminUsers/types';
import locales from '@/locales';
import { useAuthStore } from '@/store/authStore/auth.store';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query';
import { toast } from 'sonner';

const usersKey = ['admin-users'];
const updateKey = ['admin-user-update'];

export function useAdminUsers(): UseQueryResult<AdminUserType[]> {
  return useQuery({ queryKey: usersKey, queryFn: api.adminUsers.listUsers });
}

type UpdateVariables = { id: string; payload: AdminUserUpdate };

export function useUpdateAdminUser(): UseMutationResult<AdminUserType, Error, UpdateVariables> {
  const queryClient = useQueryClient();
  const selfId = useAuthStore((s) => s.user?.id);
  const applyStatus = useAuthStore((s) => s.applyStatus);

  return useMutation({
    mutationKey: updateKey,
    // One at a time: every permission change sends the whole set, so the last click must also be the last write.
    scope: { id: 'admin-user-update' },
    mutationFn: ({ id, payload }: UpdateVariables) => api.adminUsers.updateUser(id, payload),
    // Shown at once, so a second switch flipped before the reply builds on the first.
    onMutate: async ({ id, payload: { permissions } }) => {
      if (!permissions) return;
      await queryClient.cancelQueries({ queryKey: usersKey });
      queryClient.setQueryData<AdminUserType[]>(usersKey, (users) =>
        users?.map((user) => (user.id === id ? { ...user, permissions } : user))
      );
    },
    onSuccess: async (_data, { id, payload }) => {
      toast.success(locales.admin_user_updated, { id: 'admin-user-updated' });
      if (id === selfId && payload.role != null) {
        applyStatus(await api.auth.getStatus());
      }
    },
    onError: () => toast.error(locales.admin_update_failed),
    onSettled: async () => {
      // Refetch after the last queued change only; an earlier refetch would undo what is still waiting.
      if (queryClient.isMutating({ mutationKey: updateKey }) === 1) {
        await queryClient.invalidateQueries({ queryKey: usersKey });
      }
    }
  });
}
