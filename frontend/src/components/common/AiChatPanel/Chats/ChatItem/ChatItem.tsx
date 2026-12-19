import locales from '@/locales';
import { InputBase, Tooltip, Typography } from '@mui/material';
import { type KeyboardEvent, type MouseEvent, useState } from 'react';
import type { ChatItemProps } from '../../types';
import { ChatItemIconStyled, ChatItemStyled } from './ChatItem.styled';
import { variables } from '@/core/theme/variables';
import { isEnter } from '@/core/utils/keyboard';

export default function ChatItem({ chat, selected, onClick, onDelete, onRename }: ChatItemProps) {
  const [draft, setDraft] = useState<string>();

  const handleDeleteClick = (e: MouseEvent): void => {
    e.stopPropagation();
    onDelete();
  };

  const commit = (): void => {
    const title = draft?.trim();
    setDraft(undefined);
    if (title && title !== chat.title) {
      onRename(title);
    }
  };

  const handleKeyDown = (e: KeyboardEvent): void => {
    if (isEnter(e)) {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      setDraft(undefined);
    }
  };

  return (
    <ChatItemStyled $selected={selected} onClick={onClick} data-testid='ai-chat-item'>
      {draft !== undefined ? (
        <InputBase
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={handleKeyDown}
          onClick={(e) => e.stopPropagation()}
          inputProps={{ maxLength: 255, 'aria-label': locales.ai_rename_chat, 'data-testid': 'ai-chat-rename-input' }}
          sx={{ fontSize: variables.fontSize.sm, p: 0, minWidth: 0, flex: 1 }}
        />
      ) : (
        <Tooltip title={`${chat.title} · ${locales.ai_rename_chat}: double-click`} enterDelay={500}>
          <Typography
            variant='caption'
            noWrap
            sx={{ fontWeight: selected ? 500 : 400, color: 'inherit', minWidth: 0 }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setDraft(chat.title);
            }}
          >
            {chat.title}
          </Typography>
        </Tooltip>
      )}

      <ChatItemIconStyled type='close' size='xs' onClick={handleDeleteClick} $selected={selected} />
    </ChatItemStyled>
  );
}
