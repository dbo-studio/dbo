import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import Kbd from '@/components/base/Kbd/Kbd';
import { hasEditorTab } from '@/core/db/connectionAliases';
import { openSettings } from '@/core/settings/openSettings';
import { shortcuts } from '@/core/utils';
import { useCurrentConnection } from '@/hooks';
import locales from '@/locales';
import { useCommandPaletteStore } from '@/store/commandPalette/commandPalette.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { Box, Button, Typography } from '@mui/material';
import type { JSX } from 'react';

const SHORTCUTS = [
  shortcuts.newTab,
  shortcuts.runQuery,
  shortcuts.reloadTab,
  shortcuts.openAssistant
];

/** Shown when a connection is open but no tab is: the next step and the keys worth knowing. */
export default function WorkspaceEmpty(): JSX.Element {
  const connection = useCurrentConnection();
  const addEditorTab = useTabStore((state) => state.addEditorTab);

  return (
    <Box sx={{ flex: 1, overflowY: 'auto', display: 'flex', p: 3 }} data-testid='workspace-empty'>
      <Box sx={{ m: 'auto', width: 'min(320px, 100%)' }}>
        <Typography variant='subtitle1' color='textTitle'>
          {locales.workspace_empty_title}
        </Typography>
        <Typography variant='body2' color='text.secondary' sx={{ mt: 0.5 }}>
          {locales.workspace_empty_description}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, mt: 2, mb: 3, flexWrap: 'wrap' }}>
          {hasEditorTab(connection?.type) && (
            <Button variant='contained' onClick={(): void => void addEditorTab()}>
              {locales.open_editor}
            </Button>
          )}
          <Button
            variant='outlined'
            startIcon={<CustomIcon type='search' size='s' color='currentColor' />}
            onClick={(): void => useCommandPaletteStore.getState().toggle()}
          >
            {locales.search}
          </Button>
        </Box>
        {SHORTCUTS.map((item) => (
          <Box
            key={item.id}
            sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, py: 0.5 }}
          >
            <Typography variant='body2' color='text.secondary'>
              {item.label}
            </Typography>
            <Kbd commands={item.command} />
          </Box>
        ))}
        <Button
          sx={{ mt: 1, ml: -1 }}
          onClick={(): void => openSettings({ section: 2 })}
          data-testid='workspace-all-shortcuts'
        >
          {locales.workspace_all_shortcuts}
        </Button>
      </Box>
    </Box>
  );
}
