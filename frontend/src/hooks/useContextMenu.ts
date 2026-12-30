import { useCallback, useState } from 'react';

export const useContextMenu = (): {
  contextMenuPosition: { mouseX: number; mouseY: number } | null;
  handleContextMenu: (event: React.MouseEvent) => void;
  handleCloseContextMenu: () => void;
} => {
  const [contextMenuPosition, setContextMenuPosition] = useState<{ mouseX: number; mouseY: number } | null>(null);

  const handleContextMenu = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      // A button pressed from the keyboard has no pointer position, so open the menu at the button.
      const rect = event.clientX || event.clientY ? null : event.currentTarget.getBoundingClientRect();
      setContextMenuPosition(
        contextMenuPosition === null
          ? {
              mouseX: (rect ? rect.left : event.clientX) + 2,
              mouseY: (rect ? rect.bottom : event.clientY) - 6
            }
          : null
      );
    },
    [contextMenuPosition]
  );

  const handleCloseContextMenu = useCallback(() => {
    setContextMenuPosition(null);
  }, []);

  return { contextMenuPosition, handleContextMenu, handleCloseContextMenu };
};
