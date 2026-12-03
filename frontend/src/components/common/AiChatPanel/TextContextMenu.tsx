import ContextMenu from '@/components/base/ContextMenu/ContextMenu';
import type { MenuType } from '@/components/base/ContextMenu/types';
import { useContextMenu } from '@/hooks';
import locales from '@/locales';
import { useState, type JSX, type MouseEvent } from 'react';

type Props = {
  /** Cut and Paste show only for an editable field. */
  editable?: { cut: () => void; paste: () => void };
  /** Root whose contents "Select all" selects. */
  getRoot: () => HTMLElement | null;
};

/** Webviews can refuse the async clipboard; execCommand still works inside a click. */
export function copyText(text: string): void {
  navigator.clipboard.writeText(text).catch(() => {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  });
}

/** Native menu is off in the app shell, so text areas need their own Copy / Select all. */
export function useTextContextMenu({ editable, getRoot }: Props): {
  onContextMenu: (event: MouseEvent) => void;
  menu: JSX.Element;
} {
  const { contextMenuPosition, handleContextMenu, handleCloseContextMenu } = useContextMenu();
  // Opening the menu can clear the selection, so keep the text from the right-click moment.
  const [selected, setSelected] = useState('');

  const onContextMenu = (event: MouseEvent): void => {
    // A nested editor (message edit) owns its own menu.
    if (!editable && (event.target as Element).closest('[contenteditable="true"]')) return;
    setSelected(window.getSelection()?.toString() ?? '');
    handleContextMenu(event);
    event.stopPropagation();
  };

  const items: MenuType[] = [
    ...(editable
      ? [{ name: locales.cut, action: editable.cut, disabled: !selected, closeAfterAction: true }]
      : []),
    {
      name: locales.copy,
      disabled: !selected,
      closeAfterAction: true,
      action: () => copyText(selected)
    },
    ...(editable ? [{ name: locales.paste, action: editable.paste, closeAfterAction: true }] : []),
    { name: '', separator: true },
    {
      name: locales.select_all,
      closeAfterAction: true,
      action: () => {
        const root = getRoot();
        const sel = window.getSelection();
        if (!root || !sel) return;
        const range = document.createRange();
        range.selectNodeContents(root);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  ];

  return {
    onContextMenu,
    menu: <ContextMenu focusFirstItem menu={items} contextMenu={contextMenuPosition} onClose={handleCloseContextMenu} />
  };
}
