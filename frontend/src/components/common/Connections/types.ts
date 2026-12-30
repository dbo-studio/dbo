import type { ConnectionType, ContextMenuType } from '@/types';

export type ConnectionItemStyledProps = {
  selected?: boolean;
};

export type ConnectionItemProps = {
  connection: ConnectionType;
  selected?: boolean;
  loading: boolean;
  onClick: () => void;
  overlay?: boolean;
};

export type ConnectionContextMenuProps = {
  connection: ConnectionType;
  contextMenu: ContextMenuType;
  onClose: () => void;
  /** Runs before the chosen action; not when the menu is only dismissed. */
  onAction?: () => void;
};

export type ConnectionsProps = {
  expanded?: boolean;
  /** Pinned under the connection list (the rail's areas). */
  footer?: React.ReactNode;
};

export type MobileConnectionListProps = {
  /** Called after the user picks the connection that is already current. */
  onOpenCurrent: () => void;
};

export type ConnectionActionSheetProps = {
  connection: ConnectionType;
  onClose: () => void;
};
