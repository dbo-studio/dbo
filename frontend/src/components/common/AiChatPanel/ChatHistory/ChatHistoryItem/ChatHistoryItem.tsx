import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { buttonProps } from '@/core/utils/keyboard';
import locales from '@/locales';
import { Box, Tooltip, Typography } from '@mui/material';
import type { KeyboardEvent, MouseEvent } from 'react';
import { relativeTime } from '../../utils/relativeTime';
import { ChatHistoryItemStyled } from '../ChatHistory.styled';
import { ChatHistoryItemProps } from '../types';
import SessionStatusBadge from '../SessionStatusBadge';
import { variables } from '@/core/theme/variables';

const stop =
  (handler: () => void) =>
  (event: MouseEvent): void => {
    event.stopPropagation();
    handler();
  };

const action = (label: string, handler: () => void) => ({
  role: 'button',
  tabIndex: 0,
  'aria-label': label,
  onClick: stop(handler),
  onKeyDown: (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    handler();
  }
});

export default function ChatHistoryItem({
  item,
  onClick,
  onDelete,
  onTogglePin,
  onExport,
  selected = false
}: ChatHistoryItemProps) {
  return (
    <ChatHistoryItemStyled
      direction='row'
      onClick={onClick}
      {...buttonProps(onClick)}
      className={selected ? 'is-selected' : undefined}
      data-testid='ai-history-item'
      data-selected={selected}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
        <CustomIcon type={item.pinned ? 'pin' : 'message'} size='xs' />
        <Box sx={{ ml: 1, minWidth: 0 }}>
          <Typography color={'textText'} variant='caption' noWrap sx={{ display: 'block' }}>
            {item.title}
          </Typography>
          {/* The status sits on the meta line so long titles keep their room. */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            <Typography color={'textSubdued'} variant='caption' sx={{ fontSize: variables.fontSize.xxs }}>
              {relativeTime(item.updatedAt ?? item.createdAt)}
            </Typography>
            <SessionStatusBadge chatId={item.id} />
          </Box>
        </Box>
      </Box>
      <Box className='history-actions'>
        <Tooltip title={item.pinned ? locales.ai_history_unpin : locales.ai_history_pin}>
          <span
            data-testid='ai-history-pin'
            {...action(item.pinned ? locales.ai_history_unpin : locales.ai_history_pin, onTogglePin)}
          >
            <CustomIcon type={item.pinned ? 'pinOff' : 'pin'} size='xs' />
          </span>
        </Tooltip>
        <Tooltip title={locales.ai_history_export}>
          <span data-testid='ai-history-export' {...action(locales.ai_history_export, onExport)}>
            <CustomIcon type='download' size='xs' />
          </span>
        </Tooltip>
        <Tooltip title={locales.ai_history_delete}>
          <span data-testid='ai-history-delete' {...action(locales.ai_history_delete, onDelete)}>
            <CustomIcon type='close' size='xs' />
          </span>
        </Tooltip>
      </Box>
    </ChatHistoryItemStyled>
  );
}
