import api from '@/api';
import type { DashboardType, DashboardTab, CardLayout } from '@/api/dashboard/types';
import Modal from '@/components/base/Modal/Modal';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { tools } from '@/core/utils';
import locales from '@/locales';
import { Button, Stack, InputBase, Typography, IconButton } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';

type Props = { board: DashboardType; onSave: (board: DashboardType, id: string) => void; onClose: () => void };
export default function TabEditor({ board, onSave, onClose }: Props): JSX.Element {
  const [tabs, setTabs] = useState(board.tabs);
  const [cards, setCards] = useState<CardLayout[]>(() =>
    board.cards.map(({ id, x, y, w, h, tabId }) => ({ id, x, y, w, h, tabId }))
  );
  const [selected, setSelected] = useState(board.tabs[0].id);
  const { mutate: save, isPending } = useMutation({
    scope: { id: `board-layout-${board.id}` },
    mutationFn: () =>
      api.dashboard.updateLayout(
        board.id,
        cards,
        tabs.map((tab) => ({ ...tab, name: tab.name.trim() }))
      ),
    onSuccess: (saved) => onSave(saved, selected),
    onError: () => toast.error(locales.action_failed)
  });
  const reorder = (index: number, to: number): void => {
    const next = [...tabs];
    next.splice(to, 0, ...next.splice(index, 1));
    setTabs(next);
  };
  const move = (items: CardLayout[], ids: Set<number>, tabId: string): void => {
    let bottom = items.filter((card) => card.tabId === tabId).reduce((max, cell) => Math.max(max, cell.y + cell.h), 0);
    setCards(
      items.map((cell) => {
        if (!ids.has(cell.id)) return cell;
        const y = bottom;
        bottom += cell.h;
        return { ...cell, tabId, y };
      })
    );
    setSelected(tabId);
  };
  const remove = (tab: DashboardTab): void => {
    const next = tabs.filter((item) => item.id !== tab.id);
    move(cards, new Set(cards.filter((cell) => cell.tabId === tab.id).map((cell) => cell.id)), next[0].id);
    setTabs(next);
  };
  const valid = tabs.every(
    (tab) => tab.name.trim() && tabs.filter((other) => other.name.trim() === tab.name.trim()).length === 1
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={locales.dashboard_tabs}
      footer={
        <>
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button disabled={!valid || isPending} variant='contained' onClick={() => save()} data-testid='save-tabs'>
            {locales.save}
          </Button>
        </>
      }
    >
      <Stack spacing={1}>
        <Typography variant='body2'>{locales.dashboard_tab_hint}</Typography>
        {tabs.map((tab, i) => (
          <Stack key={tab.id} direction='row' sx={{ alignItems: 'center' }} spacing={1} data-testid='tab-row'>
            <InputBase
              fullWidth
              placeholder={locales.dashboard_tab_name}
              inputProps={{ 'aria-label': locales.dashboard_tab_name, 'data-testid': 'tab-name', maxLength: 80 }}
              value={tab.name}
              onChange={(event) =>
                setTabs(tabs.map((item) => (item.id === tab.id ? { ...item, name: event.target.value } : item)))
              }
            />
            <IconButton
              disabled={i === 0}
              aria-label={locales.dashboard_tab_up}
              data-testid='tab-up'
              onClick={() => reorder(i, i - 1)}
            >
              ↑
            </IconButton>
            <IconButton
              disabled={i === tabs.length - 1}
              aria-label={locales.dashboard_tab_down}
              data-testid='tab-down'
              onClick={() => reorder(i, i + 1)}
            >
              ↓
            </IconButton>
            <Button disabled={tabs.length === 1} data-testid='delete-tab' color='error' onClick={() => remove(tab)}>
              {locales.delete}
            </Button>
          </Stack>
        ))}
        <Button
          data-testid='add-tab'
          disabled={tabs.length >= 100}
          onClick={() => {
            const id = tools.uuid();
            setTabs([...tabs, { id, name: '' }]);
            setSelected(id);
          }}
        >
          {locales.dashboard_tab_add}
        </Button>
        {tabs.length > 1 && (
          <>
            <Typography variant='subtitle2'>{locales.dashboard_tab_move}</Typography>
            {cards.map((cell) => {
              const source = board.cards.find((card) => card.id === cell.id);
              return (
                <Stack key={cell.id} direction='row' spacing={1} sx={{ alignItems: 'center' }}>
                  <Typography variant='body2' noWrap sx={{ flex: 1 }}>
                    {source?.kind ? source.content : source?.question?.name}
                  </Typography>
                  <SelectInput
                    testId={`move-card-${cell.id}`}
                    value={cell.tabId}
                    options={tabs.map((tab) => ({ label: tab.name, value: tab.id }))}
                    onChange={(option) => move(cards, new Set([cell.id]), String((option as SelectInputOption).value))}
                  />
                </Stack>
              );
            })}
          </>
        )}
      </Stack>
    </Modal>
  );
}
