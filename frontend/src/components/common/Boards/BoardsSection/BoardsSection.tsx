import type { Folder } from '../Collections';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconProps } from '@/components/base/CustomIcon/types';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import { type JSX, type MouseEvent, useState } from 'react';
import { BoardsItemStyled, BoardsSectionHeaderStyled } from '../Boards.styled';

type Item = { id: number; name: string; collectionId?: number };
type Kind = 'dashboard' | 'report';

type SectionAction = { label: string; icon: IconProps['type']; testId: string; onClick: () => void };

type BoardsSectionProps = {
  kind: Kind;
  title: string;
  icon: IconProps['type'];
  folders: Folder[];
  onFolder: (folder: Folder) => void;
  items: Item[];
  actions: SectionAction[];
  onOpen: (item: Item) => void;
  onMenu: (event: MouseEvent, item: Item) => void;
};

export default function BoardsSection({
  kind,
  title,
  icon,
  folders,
  onFolder,
  items,
  actions,
  onOpen,
  onMenu
}: BoardsSectionProps): JSX.Element {
  const [open, setOpen] = useState(true);

  const tree = (parent: number): JSX.Element => (
    <Box sx={{ pl: parent ? 1.5 : 0 }}>
      {folders
        .filter((f) => (folders.some((p) => p.id === f.parentId) ? f.parentId : 0) === parent)
        .map((f) => (
          <details key={f.id} open>
            <summary style={{ cursor: 'pointer' }}>
              {f.name}
              {f.owned && (
                <IconButton
                  aria-label={'Edit ' + f.name}
                  onClick={(event) => {
                    event.preventDefault();
                    onFolder(f);
                  }}
                >
                  <CustomIcon type='pen' size='xs' />
                </IconButton>
              )}
            </summary>
            {tree(f.id)}
          </details>
        ))}
      {items
        .filter((item) => (folders.some((f) => f.id === item.collectionId) ? item.collectionId : 0) === parent)
        .map((item) => (
          <BoardsItemStyled
            key={item.id}
            tabIndex={0}
            data-testid='boards-item'
            data-kind={kind}
            data-name={item.name}
            onClick={() => onOpen(item)}
            onKeyDown={(event) => event.key === 'Enter' && onOpen(item)}
            onContextMenu={(event) => onMenu(event, item)}
          >
            <CustomIcon type={icon} size='xs' />
            <Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0 }}>
              {item.name}
            </Typography>
          </BoardsItemStyled>
        ))}
    </Box>
  );
  return (
    <Box data-testid='boards-section' data-kind={kind}>
      <BoardsSectionHeaderStyled role='button' aria-expanded={open} onClick={() => setOpen(!open)}>
        <CustomIcon type={open ? 'chevronDown' : 'chevronRight'} size='xs' />
        <Typography variant='caption' sx={{ flex: 1, fontWeight: 600 }}>
          {title} · {items.length}
        </Typography>
        {actions.map((action) => (
          <Tooltip key={action.testId} title={action.label}>
            <IconButton
              aria-label={action.label}
              data-testid={action.testId}
              onClick={(event) => {
                event.stopPropagation();
                action.onClick();
              }}
            >
              <CustomIcon type={action.icon} size='xs' />
            </IconButton>
          </Tooltip>
        ))}
      </BoardsSectionHeaderStyled>
      {open && tree(0)}
    </Box>
  );
}
