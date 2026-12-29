import { openBottomPanel } from '@/core/bottomPanel';
import { TabMode } from '@/core/enums';
import { openSettings } from '@/core/settings/openSettings';
import { shortcuts } from '@/core/utils';
import { useCurrentConnection, useResponsiveSidebar, useShortcut } from '@/hooks';
import { focusAssistant, useAiBridge } from '@/hooks/useAiBridge';
import { Dialog, DialogTitle, List, ListItemButton } from '@mui/material';
import { openSqlPaths } from '@/hooks/useSqlFiles';
import { useSqlPrompt } from '@/hooks/sqlRecovery';
import { Button, DialogActions, DialogContent } from '@mui/material';
import { useDesktopMenu } from '@/hooks/useDesktopMenu';
import { useSqlFiles } from '@/hooks/useSqlFiles';
import { useLayoutMode } from '@/hooks/useLayoutMode';
import { useCommandPaletteStore } from '@/store/commandPalette/commandPalette.store';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { type JSX, useEffect } from 'react';
import AgentWorkspace from '../common/AgentWorkspace/AgentWorkspace';
import AiChatProvider from '../common/AiChatPanel/AiChatProvider/AiChatProvider';
import AppHeader from './AppHeader/AppHeader';
import AppHosts from './AppHosts';
import { LayoutBodyStyled, LayoutMainStyled, LayoutStyled } from './Layout.styled';
import CenterContainer from './MainContainer/CenterContainer.tsx';
import EndContainer from './MainContainer/EndContainer.tsx';
import ExplorerContainer from './MainContainer/ExplorerContainer.tsx';
import AppFooter from './AppFooter/AppFooter';
import StartContainer from './MainContainer/StartContainer';
import MobileConnectionsPanel from './MobileConnectionsPanel/MobileConnectionsPanel';
import SidebarDrawer from './SidebarDrawer/SidebarDrawer';

export default function Layout(): JSX.Element {
  const { useSidebarOverlay, showConnectionsRail, isMobile } = useLayoutMode();
  const sidebar = useSettingStore((state) => state.ui.sidebar);
  const showConnectionsDrawer = useSettingStore((state) => state.ui.showConnectionsDrawer);
  const agentWorkspaceOpen = useSettingStore((state) => state.ui.agentWorkspaceOpen);
  const updateUI = useSettingStore((state) => state.updateUI);
  const currentConnection = useCurrentConnection();
  const { openAssistant, prefillChat } = useAiBridge();

  useResponsiveSidebar();
  const { recent, setRecent } = useDesktopMenu();
  useSqlFiles();
  const prompt = useSqlPrompt((state) => state.prompt);

  useShortcut(shortcuts.openAssistant, () => {
    const selectedTab = useTabStore.getState().selectedTab();
    if (selectedTab?.mode === TabMode.Query) {
      const query = useTabStore.getState().getQuery();
      if (query) {
        prefillChat('', false, { querySnippet: query });
      }
    }
    openAssistant(0);
  });

  useShortcut(shortcuts.focusAssistant, focusAssistant);

  // The workspace needs a connection and the desktop layout: in the overlay
  // layout the panels are modal drawers that would trap focus behind it.
  const canOpenWorkspace = Boolean(currentConnection) && !useSidebarOverlay;
  const workspaceOpen = agentWorkspaceOpen && canOpenWorkspace;

  useEffect(() => {
    if (agentWorkspaceOpen && !canOpenWorkspace) {
      updateUI({ agentWorkspaceOpen: false });
    }
  }, [agentWorkspaceOpen, canOpenWorkspace, updateUI]);

  useShortcut(shortcuts.toggleAgentWorkspace, () => {
    if (canOpenWorkspace) {
      updateUI({ agentWorkspaceOpen: !useSettingStore.getState().ui.agentWorkspaceOpen });
    }
  });

  useShortcut(shortcuts.toggleBottomPanel, () => {
    if (!useSidebarOverlay) openBottomPanel();
  });

  useShortcut(shortcuts.commandPalette, () => {
    useCommandPaletteStore.getState().toggle();
  });

  useShortcut(shortcuts.openShortcuts, () => {
    openSettings({ section: 2 });
  });

  const closeLeftSidebar = (): void => {
    updateUI({ sidebar: { ...sidebar, showLeft: false } });
  };

  const closeRightSidebar = (): void => {
    updateUI({ sidebar: { ...sidebar, showRight: false } });
  };

  const closeConnectionsDrawer = (): void => {
    updateUI({ showConnectionsDrawer: false });
  };

  // The activity bar areas (Boards, Backup) and the connection switcher work without a connection.
  const showExplorer = Boolean(sidebar.showLeft && (showConnectionsRail || currentConnection));
  const showAssistant = Boolean(currentConnection && sidebar.showRight);
  const assistantVisible = showAssistant && Number(sidebar.rightSidebarTab ?? 0) === 0;

  const renderMain = (): JSX.Element => {
    if (useSidebarOverlay) {
      return (
        <>
          <SidebarDrawer open={showConnectionsDrawer} onClose={closeConnectionsDrawer} anchor='left'>
            <MobileConnectionsPanel />
          </SidebarDrawer>
          <SidebarDrawer open={showExplorer} onClose={closeLeftSidebar} anchor='left'>
            <ExplorerContainer overlay fullPage={isMobile} />
          </SidebarDrawer>
          <CenterContainer />
          <SidebarDrawer open={showAssistant} onClose={closeRightSidebar} anchor='right'>
            <EndContainer overlay fullPage={isMobile} />
          </SidebarDrawer>
        </>
      );
    }

    return (
      <>
        {showExplorer && <ExplorerContainer />}
        <CenterContainer />
        {showAssistant && <EndContainer />}
      </>
    );
  };

  return (
    <AiChatProvider active={assistantVisible || workspaceOpen}>
      <Dialog open={!!prompt} onClose={() => prompt?.resolve('cancel')}>
        <DialogTitle>Save changes before closing?</DialogTitle>
        <DialogContent>{prompt?.names.join(', ')}</DialogContent>
        <DialogActions>
          <Button onClick={() => prompt?.resolve('discard')}>Don’t Save</Button>
          <Button autoFocus onClick={() => prompt?.resolve('cancel')}>
            Cancel
          </Button>
          <Button variant='contained' onClick={() => prompt?.resolve('save')}>
            {prompt && prompt.names.length > 1 ? 'Save All' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={recent.length > 0} onClose={() => setRecent([])}>
        <DialogTitle>Open Recent</DialogTitle>
        <List>
          {recent.map((path) => (
            <ListItemButton
              key={path}
              onClick={() => {
                setRecent([]);
                void openSqlPaths([path]);
              }}
            >
              {path}
            </ListItemButton>
          ))}
        </List>
      </Dialog>
      <LayoutStyled inert={workspaceOpen}>
        <AppHosts />
        <AppHeader />
        <LayoutBodyStyled>
          {showConnectionsRail && <StartContainer />}
          <LayoutMainStyled>{renderMain()}</LayoutMainStyled>
        </LayoutBodyStyled>
        {!useSidebarOverlay && <AppFooter />}
      </LayoutStyled>
      {workspaceOpen && <AgentWorkspace />}
    </AiChatProvider>
  );
}
