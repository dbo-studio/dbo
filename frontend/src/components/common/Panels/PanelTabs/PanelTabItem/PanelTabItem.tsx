'use no memo';

import { isWebPath } from '@/core/sqlFiles/webFiles';
import ContextMenu from '@/components/base/ContextMenu/ContextMenu.tsx';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon.tsx';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import {
  PanelTabContentStyled,
  PanelTabIconStyled,
  PanelTabItemStyled,
  PanelTabNameStyled
} from '@/components/common/Panels/PanelTabs/PanelTabItem/PanelTabItem.styled.ts';
import { parseObjectNodeId } from '@/core/db';
import locales from '@/locales';
import { isSqlEditor } from '@/core/sqlFiles/binding';
import { TabMode } from '@/core/enums';
import { shortcuts } from '@/core/utils';
import { useContextMenu, useShortcut } from '@/hooks';
import { useTabStore } from '@/store/tabStore/tab.store.ts';
import { selectTabs } from '@/store/tabStore/tabs';
import type { TabType } from '@/types';
import { Tooltip } from '@mui/material';
import type { JSX } from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { usePanelTabMenu } from '../../hooks/usePanelTabMenu';
import { useRemoveTab } from '../../hooks/useRemoveTab';
import { useSwitchTab } from '../../hooks/useSwitchTab';

const toTestIdSlug = (name: string): string => name.toLowerCase().replace(/\s+/g, '-');

const TAB_MODE_ICON: Record<TabMode, keyof typeof IconTypes> = {
  [TabMode.Data]: 'sheet',
  [TabMode.Query]: 'sql',
  [TabMode.Object]: 'pen',
  [TabMode.ObjectDetail]: 'pen',
  [TabMode.Diagram]: 'layout',
  [TabMode.Dashboard]: 'layout',
  [TabMode.Question]: 'chart',
  [TabMode.Settings]: 'settings',
  [TabMode.Backup]: 'backup',
  [TabMode.Browse]: 'key',
  [TabMode.Collection]: 'structure',
  [TabMode.Tool]: 'terminal'
};

const TOOL_ICON: Record<string, keyof typeof IconTypes> = { pubsub: 'send' };

export default function PanelTabItem({ tab, overlay = false }: { tab: TabType; overlay?: boolean }): JSX.Element {
  const selectedTabId = useTabStore((state) => state.selectedTabId);
  const tabRef = useRef<HTMLDivElement | null>(null);
  const isSettings = tab.mode === TabMode.Settings || tab.mode === TabMode.Backup;
  const selected = selectedTabId === tab.id;
  // Same table name open from another database/schema: show where it lives.
  const hasNameClash = useTabStore(
    (state) =>
      tab.mode === TabMode.Data &&
      selectTabs(state).some(
        (other) =>
          other.id !== tab.id &&
          other.mode === TabMode.Data &&
          other.connectionId === tab.connectionId &&
          other.name === tab.name
      )
  );
  const location = hasNameClash && tab.mode === TabMode.Data ? parseObjectNodeId(tab.nodeId) : undefined;
  const editor = isSqlEditor(tab) ? tab : undefined;
  const qualifier = location ? [location.database, location.schema].filter(Boolean).join('.') : '';
  const label = qualifier ? `${tab.name} (${qualifier})` : tab.name;

  const { contextMenuPosition, handleContextMenu, handleCloseContextMenu } = useContextMenu();
  const { handleSwitchTab } = useSwitchTab();
  const { handleRemoveTab } = useRemoveTab();

  const menu = usePanelTabMenu(tab);

  const handleTabClick = useCallback((): void => {
    handleSwitchTab(tab.id);
  }, [handleSwitchTab, tab.id]);

  const handleCloseClick = useCallback(
    (e: React.MouseEvent): void => {
      e.stopPropagation();
      e.preventDefault();
      handleRemoveTab(tab.id).catch(() => undefined);
    },
    [handleRemoveTab, tab.id]
  );

  useShortcut(shortcuts.closeTab, () => {
    if (overlay || !selected) {
      return;
    }
    void handleRemoveTab(selectedTabId ?? '');
  });

  useEffect(() => {
    if (overlay || !selected) {
      return;
    }
    tabRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center'
    });
  }, [overlay, selected]);

  return (
    <>
      <PanelTabItemStyled
        ref={tabRef}
        selected={selected}
        compact={isSettings}
        data-testid={`workspace-tab-${toTestIdSlug(tab.name)}`}
        data-tab-id={tab.id}
        data-dirty={!!editor?.dirty}
        aria-label={editor ? label + (editor.dirty ? ' · ' + locales.sql_file_unsaved : '') : undefined}
        onContextMenu={overlay ? undefined : handleContextMenu}
        onClick={overlay ? undefined : handleTabClick}
      >
        <PanelTabContentStyled>
          <PanelTabIconStyled data-testid={`workspace-tab-icon-${tab.mode}`}>
            <CustomIcon
              type={(tab.mode === TabMode.Tool && 'toolId' in tab && TOOL_ICON[tab.toolId]) || TAB_MODE_ICON[tab.mode]}
              size='xs'
              color='currentColor'
            />
          </PanelTabIconStyled>
          {editor?.file?.readOnly && <CustomIcon type='lock' size='xs' />}
          {editor?.dirty && (
            <span aria-hidden='true' data-testid='sql-dirty'>
              ●
            </span>
          )}
          <Tooltip title={editor?.file && !isWebPath(editor.file.path) ? editor.file.path : label} placement={'bottom'}>
            <PanelTabNameStyled
              component={'span'}
              variant='subtitle2'
              sx={{ fontStyle: editor && !editor.file ? 'italic' : 'normal' }}
            >
              {label}
            </PanelTabNameStyled>
          </Tooltip>
        </PanelTabContentStyled>
        <CustomIcon type='close' size='s' onClick={overlay ? undefined : handleCloseClick} />
      </PanelTabItemStyled>
      {!overlay && <ContextMenu menu={menu} contextMenu={contextMenuPosition} onClose={handleCloseContextMenu} />}
    </>
  );
}
