import type { AdminConnectionCatalogItemType } from '@/api/connection/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import { getConnectionAlias } from '@/core/db/connectionAliases';
import { Box, Checkbox, Typography } from '@mui/material';
import type { JSX } from 'react';
import { ShareModalPickerRowStyled } from './AdminShareConnectionsModal.styled';

type Props = {
  connection: AdminConnectionCatalogItemType;
  checked: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
};

export default function ShareConnectionPickerRow({ connection, checked, disabled, onToggle }: Props): JSX.Element {
  const engineIcon = (getConnectionAlias(connection.type)?.logo ?? connection.type) as keyof typeof IconTypes;

  return (
    <ShareModalPickerRowStyled data-testid={`admin-share-connection-${connection.name}`}>
      <Checkbox
        size='small'
        checked={checked}
        disabled={disabled}
        sx={{ p: 0.5 }}
        onChange={(_, next): void => onToggle(next)}
      />
      <CustomIcon type={engineIcon} size='m' />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant='body2' noWrap title={connection.name}>
          {connection.name}
        </Typography>
        <Typography variant='caption' color='textText' component='div' noWrap title={connection.ownerEmail}>
          {connection.ownerEmail}
        </Typography>
      </Box>
    </ShareModalPickerRowStyled>
  );
}
