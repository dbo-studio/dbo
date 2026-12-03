import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { getAiStatus } from '@/core/ai/aiStatus';
import { useAiStore } from '@/store/aiStore/ai.store';
import type { ChatBoxProps } from '../types';
import { ChatBoxStyled, ComposerFieldStyled, ComposerFooterStyled, SendButtonStyled } from './ChatBox.styled';
import ChatContext from './ChatContext/ChatContext';
import ContextAdd from './ChatContext/ContextAdd';
import ContextBudget from './ContextBudget';
import PinnedPlan from './PinnedPlan';
import QueuedMessage from './QueuedMessage';
import { useEffect, type MouseEvent } from 'react';
import ChatTextInput from './ChatTextInput/ChatTextInput';
import { ensureCaret } from './ChatTextInput/inlineChips';
import ModeBar from '../ModeBar/ModeBar';
import Providers from './Providers/Providers';
import type { AutoCompleteType } from '@/types';

// Stand-in while the autocomplete query loads, so the context row and + do not pop in.
const NO_AUTOCOMPLETE: AutoCompleteType = { databases: [], views: [], schemas: [], tables: [], columns: {} };

function focusComposer(event: MouseEvent<HTMLElement>): void {
  if (event.target !== event.currentTarget) return;
  // preventDefault keeps the caret from jumping to a button; focus() alone leaves no range.
  event.preventDefault();
  const box = event.currentTarget.querySelector<HTMLElement>('[role="textbox"]');
  if (!box) return;
  box.focus();
  ensureCaret(box);
}

export default function ChatBox({
  autocomplete = NO_AUTOCOMPLETE,
  loading,
  onSend,
  onCancel,
  autoFocus,
  variant = 'footer'
}: ChatBoxProps) {
  const isEdit = variant === 'edit';
  const providers = useAiStore((state) => state.providers);
  const aiReady = getAiStatus(providers).ready;
  const chatId = useAiStore((state) => state.currentChat?.id ?? 0);
  const queued = useAiStore((state) => state.sessions[chatId]?.queued?.text);
  const settled = useAiStore((state) => state.sessions[chatId]?.settled ?? 0);
  const setQueued = useAiStore((state) => state.setQueued);
  const hasText = useAiStore((state) =>
    isEdit ? state.editingDraft.trim() !== '' : state.context.input.trim() !== ''
  );

  // While a turn runs, Enter queues the message instead of dropping it, like Cursor.
  const send = (): void => {
    if (isEdit) {
      const text = useAiStore.getState().editingDraft.trim();
      if (!text) return;
      onSend(text);
      return;
    }
    if (!loading) {
      onSend();
      return;
    }
    const { context, updateContext } = useAiStore.getState();
    const text = context.input.trim();
    if (!text) return;
    setQueued(chatId, text);
    updateContext({ ...context, input: '' });
  };

  useEffect(() => {
    if (isEdit || loading || queued === undefined) return;
    // takeQueued waits for the running turn to settle and clears the message at once,
    // so a second mounted composer cannot send it again.
    const message = useAiStore.getState().takeQueued(chatId);
    if (message) onSend(message);
  }, [isEdit, loading, queued, settled, chatId, onSend]);

  // Setting AI up lives in the empty state and in Settings; there is nothing to type into before then.
  // Providers load async; hold the box's space so the composer does not pop in.
  if (providers === undefined) return <ChatBoxStyled aria-busy sx={{ minHeight: 112 }} data-testid='ai-composer-loading' />;
  if (!aiReady) return null;

  return (
    <ChatBoxStyled
      onMouseDown={(e) => focusComposer(e)}
    >
      {!isEdit && <PinnedPlan />}
      {!isEdit && queued !== undefined && (
        <QueuedMessage message={queued} onCancel={() => setQueued(chatId, undefined)} onSendNow={onCancel} />
      )}
      <ComposerFieldStyled
        data-testid='ai-composer-field'
        onMouseDown={(e) => focusComposer(e)}
      >
        <ChatContext autocomplete={autocomplete} />
        <ChatTextInput
          loading={loading}
          onSend={send}
          onCancel={onCancel}
          autocomplete={autocomplete}
          autoFocus={autoFocus}
          variant={variant}
        />
      </ComposerFieldStyled>
      <ComposerFooterStyled>
        <ContextAdd autocomplete={autocomplete} />
        <ModeBar />
        <Providers />
        <ContextBudget />
        {!isEdit && loading && !hasText ? (
          <SendButtonStyled onClick={onCancel} variant='contained' color='primary' data-testid='ai-chat-cancel'>
            <CustomIcon type='pause' size='xs' />
          </SendButtonStyled>
        ) : (
          // While a turn runs, a typed message is queued, exactly as Enter does.
          <SendButtonStyled onClick={send} disabled={!hasText} variant='contained' color='primary'>
            <CustomIcon type='arrowUp' size='xs' />
          </SendButtonStyled>
        )}
      </ComposerFooterStyled>
    </ChatBoxStyled>
  );
}
