'use no memo';

import { hasEditorTab } from '@/core/db/connectionAliases';
import { useCurrentConnection } from '@/hooks/useCurrentConnection';
import ResizableXBox from '@/components/base/ResizableBox/ResizableXBox';
import Pane from '@/components/common/Panels/Pane/Pane';
import { PaneSplitStyled } from '@/components/common/Panels/Pane/Pane.styled';
import { shortcuts } from '@/core/utils';
import { useShortcut } from '@/hooks';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { selectTabs, useTabStore } from '@/store/tabStore/tab.store';
import { isSplitActive } from '@/store/tabStore/tabs';
import { type JSX, useCallback, useEffect, useRef, useState } from 'react';

const SECONDARY_WIDTH_KEY = 'split-pane-width';
const MIN_PANE_WIDTH = 240;

const readWidth = (fallback: number): number => {
  try {
    const stored = Number(localStorage.getItem(SECONDARY_WIDTH_KEY));
    return stored >= MIN_PANE_WIDTH ? stored : fallback;
  } catch {
    return fallback;
  }
};

const writeWidth = (width: number): void => {
  try {
    localStorage.setItem(SECONDARY_WIDTH_KEY, String(width));
  } catch {
    // storage unavailable; width just won't persist
  }
};

export default function Panels(): JSX.Element {
  const addEditorTab = useTabStore((state) => state.addEditorTab);
  const tabs = useTabStore(selectTabs);
  const currentConnectionId = useConnectionStore((state) => state.currentConnectionId);
  const containerRef = useRef<HTMLDivElement>(null);
  const split = isSplitActive(tabs, currentConnectionId);

  const connection = useCurrentConnection();
  const editorAllowed = hasEditorTab(connection?.type);

  const addNewEmptyTab = useCallback((): void => {
    if (editorAllowed) addEditorTab();
  }, [addEditorTab, editorAllowed]);

  useShortcut(shortcuts.newTab, addNewEmptyTab);

  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const element = containerRef.current;
    // Only the split pane needs the width; observing it otherwise re-renders the active tab on every sidebar drag frame.
    if (!element || !split) return;
    const update = (): void => setContainerWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(element);
    return () => resizeObserver.disconnect();
  }, [split]);

  const maxWidth = Math.max(MIN_PANE_WIDTH, containerWidth - MIN_PANE_WIDTH);

  return (
    <PaneSplitStyled ref={containerRef}>
      <Pane pane={0} split={split} />
      {split && (
        <ResizableXBox
          direction='ltr'
          width={Math.min(readWidth(Math.round((containerWidth || 1000) / 2)), maxWidth)}
          maxWidth={maxWidth}
          onChange={writeWidth}
        >
          <Pane pane={1} split={split} />
        </ResizableXBox>
      )}
    </PaneSplitStyled>
  );
}
