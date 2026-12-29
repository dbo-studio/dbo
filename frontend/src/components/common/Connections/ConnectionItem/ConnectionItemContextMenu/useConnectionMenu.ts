import { forgetCatalog } from '@/core/search/catalog';
import api from '@/api';
import type { MenuType } from '@/components/base/ContextMenu/types';
import { resumePasswordPromptForConnection, suppressPasswordPromptForConnection } from '@/core/api';
import { canCreateConnection, PERM } from '@/core/auth/permissions';
import { useCan } from '@/hooks/useFeaturePermissions';
import { useSwitchConnection } from '@/hooks/useSwitchConnection';
import { getConnectionAlias, isElasticDriver, isMongoDriver, supportsBackup } from '@/core/db/connectionAliases';
import locales from '@/locales';
import { useAuthStore } from '@/store/authStore/auth.store';
import { openBackup } from '@/core/backup/openBackup';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useTreeStore } from '@/store/treeStore/tree.store';
import type { ConnectionType } from '@/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

/** Actions available on a connection (edit, duplicate, close, delete, leave, refresh), shared by the desktop context menu and the mobile action sheet. */
export function useConnectionMenu(connection: ConnectionType | undefined): MenuType[] {
  const queryClient = useQueryClient();
  const updateUI = useSettingStore((state) => state.updateUI);

  const { mutateAsync: deleteConnectionMutation } = useMutation({
    mutationFn: api.connection.deleteConnection
  });

  const { mutateAsync: leaveShareMutation } = useMutation({
    mutationFn: api.connection.leaveShare
  });

  const mode = useAuthStore((s) => s.mode);
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const access = connection?.access ?? 'owner';
  const canEdit = access === 'owner' || access === 'editor';
  const canDelete = access === 'owner' || isAdmin;
  const canLeave = connection?.shared === true && access !== 'owner';
  const canDuplicate = canCreateConnection(mode, user);
  const can = useCan();
  const { switchConnection } = useSwitchConnection();
  const canBackup = can(PERM.backupCreate) || can(PERM.backupRestore);

  const showModal = useConfirmModalStore((state) => state.danger);
  const showWarningModal = useConfirmModalStore((state) => state.warning);
  const resetTabs = useTabStore((state) => state.reset);
  const clearCurrentConnection = useConnectionStore((state) => state.clearCurrentConnection);
  const updateConnections = useConnectionStore((state) => state.updateConnections);
  const resetTree = useTreeStore((state) => state.reset);
  const clearFocusedNodeIdForConnection = useTreeStore((state) => state.clearFocusedNodeIdForConnection);
  const clearEditorContextForConnection = useSettingStore((state) => state.clearEditorContextForConnection);

  const handleOpenConfirm = (connection: ConnectionType): void => {
    showModal(locales.delete_action, locales.connection_delete_confirm, () => {
      handleDeleteConnection(connection).catch(() => undefined);
    });
  };

  const handleRefresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({
      queryKey: ['connections']
    });
  };

  const clearConnectionLocalState = (connectionId: string | number): void => {
    useTreeStore.getState().cancelLoads(Number(connectionId));
    clearFocusedNodeIdForConnection(connectionId);
    clearEditorContextForConnection(connectionId);
  };

  const handleDeleteConnection = async (connection: ConnectionType): Promise<void> => {
    try {
      await deleteConnectionMutation(connection.id);
      await queryClient.invalidateQueries({
        queryKey: ['connections']
      });

      clearConnectionLocalState(connection.id);
      void forgetCatalog(Number(connection.id));
      resetTabs();
      toast.success(locales.connection_delete_success);
      return;
    } catch {
      /* ignored */
    }
  };

  const handleCloseConnection = async (connection: ConnectionType): Promise<boolean> => {
    const { currentConnectionId, connections } = useConnectionStore.getState();
    suppressPasswordPromptForConnection(connection.id);
    updateUI({ showConnectionPasswordPrompt: false, passwordPromptConnectionId: undefined });

    // Tear down UI first so /tree and /autocomplete cannot reconnect after the
    // temp password is wiped by the close API.
    if (connections) {
      updateConnections(
        connections.map((c) => (c.id === connection.id ? { ...c, isActive: false, isOpen: false } : c))
      );
    }

    clearConnectionLocalState(connection.id);

    if (Number(currentConnectionId) === connection.id) {
      clearCurrentConnection();
      resetTree();
    }

    try {
      await api.connection.updateConnection(connection.id, { isActive: false, isClose: true });

      await queryClient.invalidateQueries({
        queryKey: ['connections']
      });

      toast.success(locales.connection_closed_success);
      return true;
    } catch {
      toast.error(locales.connection_close_failed);
      return false;
    } finally {
      // Late in-flight /tree or /autocomplete 401s must not open the password modal.
      window.setTimeout(() => {
        resumePasswordPromptForConnection(connection.id);
      }, 1500);
    }
  };

  const needsCloseBeforeEdit = (target: ConnectionType): boolean => {
    const currentConnectionId = useConnectionStore.getState().currentConnectionId;

    return target.isOpen || target.isActive || Number(currentConnectionId) === target.id;
  };

  const handleEditConnection = (target: ConnectionType | undefined): void => {
    if (!target) {
      return;
    }

    const openEdit = (): void => {
      updateUI({ showEditConnection: target.id });
    };

    if (!needsCloseBeforeEdit(target)) {
      openEdit();
      return;
    }

    showWarningModal(locales.edit_connection, locales.connection_edit_confirm, () => {
      void (async (): Promise<void> => {
        const closed = await handleCloseConnection(target);
        if (closed) {
          openEdit();
        }
      })();
    });
  };

  const handleDuplicateConnection = (target: ConnectionType | undefined): void => {
    if (!target) {
      return;
    }

    updateUI({ showAddConnection: true, duplicateConnectionId: target.id });
  };

  const handleLeaveConnection = (target: ConnectionType): void => {
    showWarningModal(locales.share_leave, locales.share_leave_confirm, () => {
      void (async (): Promise<void> => {
        try {
          await leaveShareMutation(target.id);
          await queryClient.invalidateQueries({ queryKey: ['connections'] });
          if (Number(useConnectionStore.getState().currentConnectionId) === target.id) {
            clearCurrentConnection();
            resetTree();
          }
          toast.success(locales.share_left);
        } catch {
          toast.error(locales.share_failed);
        }
      })();
    });
  };

  if (!connection) return [];

  const menu: MenuType[] = [
    ...(getConnectionAlias(connection.type) && can(PERM.dataCli)
      ? [
          {
            name: connection.type === 'sqlite' ? locales.server_database_info : locales.nosql_tool_server,
            icon: 'database' as const,
            action: () => {
              const open = async (): Promise<void> => {
                await switchConnection(connection);
                if (Number(useConnectionStore.getState().currentConnectionId) === connection.id) {
                  const title = connection.type === 'sqlite' ? locales.server_database_info : locales.nosql_tool_server;
                  // MongoDB has a page per panel (the tree's Server group) instead of one tabbed tool.
                  if (isMongoDriver(connection.type)) useTabStore.getState().addToolTab('server-status', title);
                  else if (isElasticDriver(connection.type))
                    useTabStore.getState().addToolTab('es-cluster', locales.es_health);
                  else useTabStore.getState().addToolTab('server', title);
                }
              };
              void open();
            },
            closeBeforeAction: true
          }
        ]
      : []),
    ...(canEdit
      ? [
          {
            name: locales.edit,
            icon: 'settings' as const,
            action: (): void => handleEditConnection(connection),
            closeBeforeAction: true
          }
        ]
      : []),
    ...(canDuplicate
      ? [
          {
            name: locales.duplicate,
            icon: 'copy' as const,
            action: (): void => handleDuplicateConnection(connection),
            closeBeforeAction: true
          }
        ]
      : []),
    ...(supportsBackup(connection.type) && canBackup
      ? [
          {
            name: locales.backup_restore,
            icon: 'database' as const,
            action: (): void => openBackup({ connectionId: connection.id }),
            closeBeforeAction: true
          }
        ]
      : []),
    {
      name: locales.close_connection,
      icon: 'close',
      action: () => void handleCloseConnection(connection),
      closeBeforeAction: true
    },
    ...(canDelete
      ? [
          {
            name: locales.delete,
            icon: 'delete' as const,
            action: () => void handleOpenConfirm(connection),
            closeBeforeAction: true
          }
        ]
      : []),
    ...(canLeave
      ? [
          {
            name: locales.share_leave,
            icon: 'close' as const,
            action: (): void => handleLeaveConnection(connection),
            closeBeforeAction: true
          }
        ]
      : []),
    {
      name: locales.refresh,
      icon: 'refresh',
      action: () => void handleRefresh(),
      closeBeforeAction: true
    }
  ];

  return menu;
}
