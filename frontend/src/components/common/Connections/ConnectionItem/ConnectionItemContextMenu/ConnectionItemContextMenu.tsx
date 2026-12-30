import ContextMenu from '@/components/base/ContextMenu/ContextMenu';
import type { JSX } from 'react';
import type { ConnectionContextMenuProps } from '../../types';
import { useConnectionMenu } from './useConnectionMenu';

export default function ConnectionItemContextMenu({
  connection,
  contextMenu,
  onClose,
  onAction
}: ConnectionContextMenuProps): JSX.Element {
  const menu = useConnectionMenu(connection).map((item) => ({
    ...item,
    action: (): void => {
      onAction?.();
      item.action?.();
    }
  }));

  return <ContextMenu menu={menu} contextMenu={contextMenu} onClose={onClose} />;
}
