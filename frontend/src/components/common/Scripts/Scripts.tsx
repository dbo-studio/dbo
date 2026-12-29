import ContextMenu from '@/components/base/ContextMenu/ContextMenu';
import type { MenuType } from '@/components/base/ContextMenu/types';
import EmptyState from '@/components/base/EmptyState/EmptyState';
import { SidebarListStyled } from '@/components/base/SidebarList/SidebarList.styled';
import { sqlFileName } from '@/core/sqlFiles/binding';
import { commands, streams } from '@/core/tauri';
import { useContextMenu } from '@/hooks/useContextMenu';
import { openSqlPaths } from '@/hooks/useSqlFiles';
import locales from '@/locales';
import { Button } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useEffect, useState } from 'react';
import ScriptFolder from './ScriptFolder/ScriptFolder';
import ScriptNameDialog from './ScriptNameDialog/ScriptNameDialog';
import type { ScriptItem, ScriptNameTarget } from './types';
import { useScriptActions } from './useScriptActions';

/** Folders of .sql files on this computer. Desktop only. */
export default function Scripts(): JSX.Element {
  const { data: folders } = useQuery({
    queryKey: ['scripts', 'folders'],
    queryFn: commands.scriptFolders,
    refetchOnMount: 'always'
  });
  const actions = useScriptActions();
  const queryClient = useQueryClient();
  useEffect(() => {
    // The watcher runs in Rust; it says that something changed and the open folders are read again.
    const stop = streams.scripts.onChanged(() => void queryClient.invalidateQueries({ queryKey: ['scripts'] }));
    return () => void stop.then((unlisten) => unlisten());
  }, [queryClient]);
  const [selected, setSelected] = useState<ScriptItem>();
  const [naming, setNaming] = useState<ScriptNameTarget>();
  const { contextMenuPosition, handleContextMenu, handleCloseContextMenu } = useContextMenu();

  const entry = (name: string, icon: MenuType['icon'], action: () => void): MenuType => ({
    name,
    icon,
    action,
    closeBeforeAction: true
  });
  const menu = (item: ScriptItem): MenuType[] => {
    const reveal = entry(locales.script_reveal, 'externalLink', () => actions.reveal(item.path));
    if (item.kind === 'file') {
      return [
        entry(locales.open, 'sql', () => void openSqlPaths([item.path])),
        entry(locales.rename, 'pen', () => setNaming({ mode: 'rename', item })),
        reveal,
        entry(locales.script_delete, 'delete', () => actions.remove(item.path, item.name))
      ];
    }
    return [
      entry(locales.script_new, 'plus', () => setNaming({ mode: 'create', item })),
      reveal,
      ...(item.kind === 'root'
        ? [entry(locales.scripts_remove_folder, 'close', () => actions.removeFolder(item.path))]
        : [])
    ];
  };

  if (folders?.length === 0) {
    return (
      <EmptyState
        icon='sql'
        title={locales.scripts}
        description={locales.scripts_empty}
        action={
          <Button variant='outlined' onClick={actions.addFolder}>
            {locales.scripts_add_folder}
          </Button>
        }
      />
    );
  }

  return (
    <SidebarListStyled data-testid='scripts-panel'>
      {folders?.map((path) => (
        <ScriptFolder
          key={path}
          depth={0}
          folder={{ kind: 'root', path, name: sqlFileName(path) }}
          onMenu={(event, item) => {
            setSelected(item);
            handleContextMenu(event);
          }}
        />
      ))}
      <Button onClick={actions.addFolder}>{locales.scripts_add_folder}</Button>
      {selected && (
        <ContextMenu menu={menu(selected)} contextMenu={contextMenuPosition} onClose={handleCloseContextMenu} />
      )}
      {naming && (
        <ScriptNameDialog
          target={naming}
          onClose={() => setNaming(undefined)}
          onSubmit={(name) =>
            naming.mode === 'rename' ? actions.rename(naming.item.path, name) : actions.create(naming.item.path, name)
          }
        />
      )}
    </SidebarListStyled>
  );
}
