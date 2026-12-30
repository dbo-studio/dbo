import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import ConnectionItemContextMenu from '@/components/common/Connections/ConnectionItem/ConnectionItemContextMenu/ConnectionItemContextMenu';
import { getConnectionAlias } from '@/core/db/connectionAliases';
import { useContextMenu } from '@/hooks';
import type { ConnectionType } from '@/types';
import { CircularProgress, IconButton, Tooltip, Typography } from '@mui/material';
import type { JSX } from 'react';
import { SwitcherRowStyled, SwitcherTextStyled } from './ConnectionSwitcher.styled';

export const engineIconOf = (connection: ConnectionType): keyof typeof IconTypes =>
  (getConnectionAlias(connection.type)?.logo ?? connection.icon ?? connection.type) as keyof typeof IconTypes;

export const engineNameOf = (connection: ConnectionType): string =>
  getConnectionAlias(connection.type)?.name ?? connection.type;

type Props = {
  connection: ConnectionType;
  selected: boolean;
  loading: boolean;
  /** Drag preview: no handlers, no menu. */
  overlay?: boolean;
  /** The connection is waiting for its password. */
  locked?: boolean;
  onPick: () => void;
  /** An action was chosen from the row's menu. Dismissing the menu keeps the switcher open. */
  onMenuAction: () => void;
};

/** One connection in the switcher. Its actions sit behind the row's own button; right-click opens the same menu. */
export default function ConnectionRow({
  connection,
  selected,
  loading,
  overlay = false,
  locked = false,
  onPick,
  onMenuAction
}: Props): JSX.Element {
  const { contextMenuPosition, handleContextMenu, handleCloseContextMenu } = useContextMenu();

  return (
    <>
      <SwitcherRowStyled
        role='option'
        aria-selected={selected}
        tabIndex={0}
        selected={selected}
        data-testid={`connection-item-${connection.name}`}
        onContextMenu={overlay ? undefined : handleContextMenu}
        onClick={() => !overlay && !contextMenuPosition && onPick()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onPick();
        }}
      >
        <CustomIcon type={engineIconOf(connection)} size='m' />
        <SwitcherTextStyled>
          <Typography variant='body2' color='textTitle' noWrap>
            {connection.name}
          </Typography>
          <Typography variant='caption' color='textSecondary' noWrap>
            {engineNameOf(connection)}
          </Typography>
        </SwitcherTextStyled>
        {loading ? (
          <CircularProgress aria-label={locales.loading} size={14} />
        ) : locked ? (
          <CustomIcon type='lock' size='s' />
        ) : (
          selected && <CustomIcon type='check' size='s' />
        )}
        {!overlay && (
          <Tooltip title={locales.more_actions}>
            <IconButton
              aria-label={`${locales.more_actions}: ${connection.name}`}
              aria-haspopup='menu'
              data-testid={`connection-actions-${connection.name}`}
              // The row picks the connection and starts a drag; this button does neither.
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                handleContextMenu(event);
              }}
            >
              <CustomIcon type='ellipsisVertical' size='s' />
            </IconButton>
          </Tooltip>
        )}
      </SwitcherRowStyled>
      <ConnectionItemContextMenu
        connection={connection}
        contextMenu={contextMenuPosition}
        onClose={handleCloseContextMenu}
        onAction={onMenuAction}
      />
    </>
  );
}
