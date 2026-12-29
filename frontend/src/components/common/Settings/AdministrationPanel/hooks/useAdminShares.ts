import api from '@/api';
import type { AdminConnectionShareType } from '@/api/connection/types';
import locales from '@/locales';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

type AdminShares = {
  shares: AdminConnectionShareType[];
  isLoading: boolean;
  pending: boolean;
  revoke: (connectionId: number, userId: string) => void;
  setRole: (connectionId: number, userId: string, role: string) => void;
  invalidate: () => Promise<void>;
};

// The API returns shares in no fixed order.
const byName = (shares: AdminConnectionShareType[]): AdminConnectionShareType[] =>
  shares.toSorted((a, b) => a.connectionName.localeCompare(b.connectionName) || a.connectionId - b.connectionId);

/** Every shared connection on this instance, and the changes an admin can make to them. */
export function useAdminShares(): AdminShares {
  const queryClient = useQueryClient();
  const { data: shares = [], isLoading } = useQuery({
    queryKey: ['admin-shares'],
    queryFn: api.connection.listAdminShares,
    select: byName
  });

  const invalidate = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['admin-shares'] });
    await queryClient.invalidateQueries({ queryKey: ['connections'] });
  };

  const revokeMutation = useMutation({
    mutationFn: ({ connectionId, userId }: { connectionId: number; userId: string }) =>
      api.connection.deleteShare(connectionId, userId),
    onSuccess: async () => {
      toast.success(locales.share_revoked);
      await invalidate();
    },
    onError: () => toast.error(locales.share_failed)
  });

  const roleMutation = useMutation({
    mutationFn: ({ connectionId, userId, role }: { connectionId: number; userId: string; role: string }) =>
      api.connection.updateShare(connectionId, userId, { role }),
    onSuccess: async () => {
      toast.success(locales.admin_user_updated);
      await invalidate();
    },
    onError: () => toast.error(locales.share_failed)
  });

  return {
    shares,
    isLoading,
    pending: revokeMutation.isPending || roleMutation.isPending,
    revoke: (connectionId, userId) => revokeMutation.mutate({ connectionId, userId }),
    setRole: (connectionId, userId, role) => roleMutation.mutate({ connectionId, userId, role }),
    invalidate
  };
}
