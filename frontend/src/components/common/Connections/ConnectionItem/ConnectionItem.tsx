'use no memo';

import locales from '@/locales';
import { buttonProps } from '@/core/utils/keyboard';
import { useContextMenu } from '@/hooks';
import { Box, CircularProgress, Tooltip } from '@mui/material';
import type { JSX } from 'react';
import { useCallback } from 'react';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import { getConnectionAlias } from '@/core/db/connectionAliases';
import type { ConnectionItemProps } from '../types';
import { ConnectionItemNameStyled, ConnectionItemStyled } from './ConnectionItem.styled';
import ConnectionItemContextMenu from './ConnectionItemContextMenu/ConnectionItemContextMenu';

export default function ConnectionItem({
  connection,
  selected = false,
  onClick,
  loading,
  overlay = false
}: ConnectionItemProps): JSX.Element {
  const { contextMenuPosition, handleContextMenu, handleCloseContextMenu } = useContextMenu();

  const handleClick = useCallback((): void => {
    if (!contextMenuPosition) {
      onClick();
    }
  }, [contextMenuPosition, onClick]);

  const engineIcon = (getConnectionAlias(connection.type)?.logo ??
    connection.icon ??
    connection.type) as keyof typeof IconTypes;

  return (
    <>
      <ConnectionItemStyled
        data-testid={`connection-item-${connection.name}`}
        selected={selected}
        onContextMenu={overlay ? undefined : handleContextMenu}
        onClick={overlay ? undefined : handleClick}
        {...(overlay ? {} : buttonProps(handleClick))}
      >
        <CustomIcon type={engineIcon} size='m' />
        {loading ? (
          <Box>
            <CircularProgress aria-label={locales.loading} size={15} color='primary' />
          </Box>
        ) : (
          <Tooltip title={connection.name} enterDelay={500}>
            <ConnectionItemNameStyled component='p' variant='caption'>
              {connection.name}
            </ConnectionItemNameStyled>
          </Tooltip>
        )}
      </ConnectionItemStyled>
      {!overlay && (
        <ConnectionItemContextMenu
          connection={connection}
          contextMenu={contextMenuPosition}
          onClose={handleCloseContextMenu}
        />
      )}
    </>
  );
}
