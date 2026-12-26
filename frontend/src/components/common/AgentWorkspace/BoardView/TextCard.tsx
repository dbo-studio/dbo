import api from '@/api';
import type { DashboardType, BoardTextType, TextCardType } from '@/api/dashboard/types';
import Modal from '@/components/base/Modal/Modal';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { Button, Stack, IconButton, InputBase, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';
import { useSetBoard } from './useSetBoard';
import { BoardCardHeadStyled, BoardCardRootStyled } from './BoardCard/BoardCard.styled';
import BoardText from './BoardText';

type Props = {
  tabId?: string;
  board: DashboardType;
  kind: BoardTextType['kind'];
  card?: TextCardType;
  onClose: () => void;
};

export function TextEditor({ board, card, kind, tabId, onClose }: Props): JSX.Element {
  const setBoard = useSetBoard(board.connectionId);
  const [content, setContent] = useState(card?.content ?? '');
  const { mutate: save, isPending } = useMutation({
    mutationFn: () =>
      card
        ? api.dashboard.editTextCard(board.id, card.id, content)
        : api.dashboard.addTextCard(board.id, { kind, content, tabId }),
    onSuccess: (saved) => {
      setBoard(saved);
      onClose();
    },
    onError: () => toast.error(locales.action_failed)
  });
  const heading = kind === 'heading';
  const label = heading ? locales.dashboard_heading : locales.dashboard_note;
  return (
    <Modal
      open
      onClose={onClose}
      title={label}
      footer={
        <>
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button
            variant='contained'
            disabled={!content.trim() || isPending}
            onClick={() => save()}
            data-testid='save-board-text'
          >
            {locales.save}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        <InputBase
          autoFocus
          fullWidth
          multiline={!heading}
          minRows={heading ? undefined : 5}
          placeholder={heading ? label : locales.dashboard_text_hint}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          inputProps={{ 'data-testid': 'board-text-input', 'aria-label': label, maxLength: heading ? 255 : 20000 }}
        />
        {content && <BoardText kind={kind} content={content} />}
      </Stack>
    </Modal>
  );
}

export default function TextCard({
  board,
  card,
  editing
}: {
  board: DashboardType;
  card: TextCardType;
  editing: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const setBoard = useSetBoard(board.connectionId);
  const { mutate, isPending } = useMutation({
    mutationFn: (action: 'duplicate' | 'remove') =>
      action === 'remove'
        ? api.dashboard.unpinCard(board.id, card.id)
        : api.dashboard.addTextCard(board.id, { kind: card.kind, content: card.content, tabId: card.tabId }),
    onSuccess: setBoard,
    onError: () => toast.error(locales.action_failed)
  });
  return (
    <BoardCardRootStyled
      editing={editing}
      data-testid='ai-board-card'
      data-kind={card.kind}
      sx={{ display: 'flex', flexDirection: 'column' }}
    >
      {editing && (
        <BoardCardHeadStyled>
          <IconButton
            className='board-drag'
            aria-label={locales.dashboard_card_move}
            data-testid='ai-board-card-drag'
            sx={{ cursor: 'grab', touchAction: 'none' }}
          >
            <CustomIcon type='grid' size='xs' />
          </IconButton>
          <Typography variant='caption' sx={{ flex: 1 }}>
            {card.kind === 'heading' ? locales.dashboard_heading : locales.dashboard_note}
          </Typography>
          <IconButton data-testid='board-edit-text' aria-label={locales.edit} onClick={() => setOpen(true)}>
            <CustomIcon type='pen' size='xs' />
          </IconButton>
          <IconButton
            data-testid='board-duplicate-card'
            aria-label={locales.duplicate}
            disabled={isPending}
            onClick={() => mutate('duplicate')}
          >
            <CustomIcon type='copy' size='xs' />
          </IconButton>
          <IconButton
            data-testid='ai-board-card-unpin'
            aria-label={locales.ai_board_unpin}
            disabled={isPending}
            onClick={() => mutate('remove')}
          >
            <CustomIcon type='close' size='xs' />
          </IconButton>
        </BoardCardHeadStyled>
      )}
      <BoardText kind={card.kind} content={card.content} />
      {open && <TextEditor board={board} card={card} kind={card.kind} onClose={() => setOpen(false)} />}
    </BoardCardRootStyled>
  );
}
