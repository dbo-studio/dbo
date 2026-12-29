import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { commands } from '@/core/tauri';
import { buttonProps } from '@/core/utils/keyboard';
import { openSqlPaths } from '@/hooks/useSqlFiles';
import locales from '@/locales';
import { Tooltip, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { SidebarItemStyled } from '@/components/base/SidebarList/SidebarList.styled';
import type { ScriptFolderProps } from '../types';

const indent = (depth: number): { pl: number } => ({ pl: 0.5 + depth * 1.5 });

/** One folder row and, once opened, what is in it. Its contents are only read when it opens. */
export default function ScriptFolder({ folder, depth, onMenu }: ScriptFolderProps): JSX.Element {
  const [open, setOpen] = useState(folder.kind === 'root');
  const { data: entries, isError } = useQuery({
    queryKey: ['scripts', 'list', folder.path],
    queryFn: () => commands.listScripts(folder.path),
    enabled: open,
    refetchOnMount: 'always'
  });
  const toggle = (): void => setOpen(!open);

  return (
    <>
      <Tooltip title={folder.kind === 'root' ? folder.path : ''} placement='right'>
        <SidebarItemStyled
          data-testid='script-folder'
          sx={indent(depth)}
          onClick={toggle}
          onContextMenu={(event) => onMenu(event, folder)}
          {...buttonProps(toggle, open)}
        >
          <CustomIcon type={open ? 'chevronDown' : 'chevronRight'} size='xs' />
          <Typography variant='body2' noWrap sx={{ fontWeight: folder.kind === 'root' ? 600 : undefined }}>
            {folder.name}
          </Typography>
        </SidebarItemStyled>
      </Tooltip>
      {open &&
        entries?.map((entry) => {
          const item = { kind: entry.dir ? 'folder' : 'file', path: entry.path, name: entry.name } as const;
          if (entry.dir) return <ScriptFolder key={entry.path} folder={item} depth={depth + 1} onMenu={onMenu} />;
          const openFile = (): void => void openSqlPaths([entry.path]);
          return (
            <SidebarItemStyled
              key={entry.path}
              data-testid='script-file'
              sx={indent(depth + 1)}
              onDoubleClick={openFile}
              onContextMenu={(event) => onMenu(event, item)}
              {...buttonProps(openFile)}
            >
              <CustomIcon type='sql' size='xs' />
              <Typography variant='body2' noWrap>
                {entry.name}
              </Typography>
            </SidebarItemStyled>
          );
        })}
      {open && (isError || entries?.length === 0) && (
        <Typography variant='caption' color='textSubdued' component='div' sx={indent(depth + 1)}>
          {isError ? locales.scripts_unavailable : locales.scripts_folder_empty}
        </Typography>
      )}
    </>
  );
}
