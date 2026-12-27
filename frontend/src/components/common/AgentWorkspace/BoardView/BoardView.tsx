import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { BoardTabs, useBoardTab } from './BoardTabs';
import TabEditor from './TabEditor';
import { useDashboardParams } from './useDashboardParams';
import { useCan } from '@/hooks/useFeaturePermissions';
import { PERM } from '@/core/auth/permissions';
import api from '@/api';
import type { DashboardType } from '@/api/dashboard/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import FilterEditor from './FilterEditor';
import { boardFilters, filterTargets } from './boardFilters';
import locales from '@/locales';
import BoardGrid from './BoardGrid';
import TextCard, { TextEditor } from './TextCard';
import { useRef } from 'react';
import type { CardLayout } from '@/api/dashboard/types';
import { ToolbarSpacerStyled, ToolbarStyled } from '@/components/base/Toolbar/Toolbar.styled';
import { Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { useLocalStorage } from 'usehooks-ts';
import ScheduleDialog from '../ScheduleDialog/ScheduleDialog';
import ShareDialog from '../ShareDialog/ShareDialog';
import ParamInput from '../ParamInput/ParamInput';
import { exportBoard } from './boardJson';
import AddCard from './AddCard/AddCard';
import BoardCard from './BoardCard/BoardCard';
import { BoardCanvasStyled, BoardFiltersStyled, BoardRootStyled } from './BoardView.styled';
import { useSetBoard } from './useSetBoard';

const REFRESH_OPTIONS: SelectInputOption[] = [
  { value: 0, label: locales.dashboard_refresh_off },
  { value: 60_000, label: locales.dashboard_refresh_1m },
  { value: 5 * 60_000, label: locales.dashboard_refresh_5m },
  { value: 15 * 60_000, label: locales.dashboard_refresh_15m }
];

/** A board: its reports in a twelve-column grid, run on open and on Refresh all; Edit arranges the cards. */
export default function BoardView({ board }: { board: DashboardType }): JSX.Element {
  const queryClient = useQueryClient();
  const setBoard = useSetBoard(board.connectionId);
  const [textKind, setTextKind] = useState<'heading' | 'markdown'>();
  const [editing, setEditing] = useState(false);
  const connections = useConnectionStore((state) => state.connections);
  const can = useCan();
  const [sharing, setSharing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [refreshMs, setRefreshMs] = useLocalStorage(`dashboard-refresh-${board.id}`, 0);
  // Typed values are applied on Enter or blur, so cards do not rerun on every key.
  const { draft, setDraft, applied, apply } = useDashboardParams(board.id);
  const [active, activate] = useBoardTab(board.tabs);
  const [managing, setManaging] = useState(false);
  const visible = board.cards.filter((card) => card.tabId === active);
  const [configuring, setConfiguring] = useState(false);
  const definitions = boardFilters(board);
  const targets = filterTargets(board);
  const filterParams = definitions
    .filter((filter) => !filter.tabId || filter.tabId === active)
    .map((filter) => {
      const target =
        filter.targets.find((candidate) =>
          targets.some(
            (item) => item.target.cardId === candidate.cardId && item.param.name === candidate.param && item.param.field
          )
        ) ?? filter.targets[0];
      const source =
        target && targets.find((item) => item.target.cardId === target.cardId && item.param.name === target.param);
      const question = source?.card.question;
      return {
        name: filter.name,
        type: filter.type,
        field: source?.param.field,
        connectionId: question?.connectionId,
        sourceName: connections?.find((conn) => Number(conn.id) === question?.connectionId)?.name,
        scope: { database: question?.database, schema: question?.schema },
        required: filter.required
      };
    });
  const defaults = Object.fromEntries(definitions.map((filter) => [filter.name, filter.default]));
  const filters = { ...defaults, ...applied };
  const shown = { ...filters, ...draft };
  const pendingRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const revisionRef = useRef(0);
  const { mutate: saveLayout } = useMutation({
    scope: { id: `board-layout-${board.id}` },
    mutationFn: ({ id, cards }: { id: number; cards: CardLayout[]; revision: number }) =>
      api.dashboard.updateLayout(id, cards),
    onSuccess: (saved, request) => {
      if (request.revision === revisionRef.current) setBoard(saved);
    },

    onError: () => void queryClient.invalidateQueries({ queryKey: ['dashboards', board.connectionId] })
  });
  const commit = (layout: CardLayout[]): void => {
    const byId = new Map(layout.map((item) => [item.id, item]));
    const cards = board.cards
      .map((card) => {
        const cell = byId.get(card.id);
        if (!cell) return card;
        return { ...card, ...cell, width: cell.w > 6 ? (2 as const) : (1 as const) };
      })
      .sort((a, b) => a.y - b.y || a.x - b.x);
    setBoard({ ...board, cards });
    clearTimeout(pendingRef.current);
    const current = ++revisionRef.current;
    pendingRef.current = setTimeout(() => {
      pendingRef.current = undefined;
      saveLayout({
        id: board.id,
        cards: cards.map(({ id, x, y, w, h, tabId }) => ({ id, x, y, w, h, tabId })),
        revision: current
      });
    }, 250);
  };

  return (
    <BoardRootStyled data-testid='ai-board' data-board={board.name} data-editing={editing}>
      <ToolbarStyled>
        <SelectInput
          testId='dashboard-auto-refresh'
          value={refreshMs as unknown as string}
          options={REFRESH_OPTIONS}
          onChange={(picked) => setRefreshMs((picked as SelectInputOption).value as number)}
        />
        {editing && <AddCard board={board} tabId={active} />}
        {editing && (
          <>
            <Button data-testid='add-heading' onClick={() => setTextKind('heading')}>
              {locales.dashboard_heading}
            </Button>
            <Button data-testid='add-markdown' onClick={() => setTextKind('markdown')}>
              {locales.dashboard_note}
            </Button>
          </>
        )}
        {textKind && <TextEditor board={board} tabId={active} kind={textKind} onClose={() => setTextKind(undefined)} />}
        {editing && (
          <Button data-testid='dashboard-manage-tabs' onClick={() => setManaging(true)}>
            {locales.dashboard_tabs}
          </Button>
        )}
        {managing && (
          <TabEditor
            board={board}
            onClose={() => setManaging(false)}
            onSave={(saved, id) => {
              clearTimeout(pendingRef.current);
              revisionRef.current++;
              setBoard(saved);
              activate(id);
              setManaging(false);
            }}
          />
        )}
        {editing && targets.length > 0 && (
          <Button data-testid='board-edit-filters' onClick={() => setConfiguring(true)}>
            {locales.dashboard_filters}
          </Button>
        )}
        {configuring && (
          <FilterEditor
            board={board}
            onClose={() => setConfiguring(false)}
            onSave={(saved) => {
              setBoard(saved);
              setDraft({});
              apply({});
              setConfiguring(false);
            }}
          />
        )}
        <ToolbarSpacerStyled />
        <Stack direction='row' spacing={2}>
          <Tooltip title={locales.ai_board_refresh}>
            <IconButton
              aria-label={locales.ai_board_refresh}
              onClick={() => void queryClient.invalidateQueries({ queryKey: ['question-run'], refetchType: 'all' })}
              data-testid='ai-board-refresh'
            >
              <CustomIcon type='refresh' />
            </IconButton>
          </Tooltip>
          {!board.shared && can(PERM.boardsShare) && (
            <Tooltip title={locales.share_title}>
              <IconButton
                aria-label={locales.share_title}
                onClick={() => setSharing(true)}
                data-testid='dashboard-share'
              >
                <CustomIcon type='share' />
              </IconButton>
            </Tooltip>
          )}
          {!board.shared && can(PERM.boardsShare) && (
            <Tooltip title={locales.schedule_title}>
              <IconButton
                aria-label={locales.schedule_title}
                onClick={() => setScheduling(true)}
                data-testid='dashboard-schedule'
              >
                <CustomIcon type='clock' />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title={locales.dashboard_export}>
            <IconButton
              aria-label={locales.dashboard_export}
              onClick={() => exportBoard(board)}
              data-testid='dashboard-export'
            >
              <CustomIcon type='export' />
            </IconButton>
          </Tooltip>
          <Tooltip title={editing ? locales.dashboard_done : locales.dashboard_edit}>
            <IconButton
              aria-label={editing ? locales.dashboard_done : locales.dashboard_edit}
              aria-pressed={editing}
              color={editing ? 'primary' : 'default'}
              onClick={() => setEditing(!editing)}
              disabled={board.readOnly}
              data-testid='dashboard-edit'
            >
              <CustomIcon type={editing ? 'check' : 'pen'} />
            </IconButton>
          </Tooltip>
        </Stack>
        <ShareDialog board={board} open={sharing} onClose={() => setSharing(false)} />
        <ScheduleDialog board={board} open={scheduling} onClose={() => setScheduling(false)} />
      </ToolbarStyled>
      <BoardCanvasStyled>
        <BoardTabs tabs={board.tabs} active={active} onSelect={activate} />
        {filterParams.length > 0 && (
          <BoardFiltersStyled data-testid='dashboard-filters'>
            {filterParams.map((param) => (
              <Stack key={param.name} spacing={0.25}>
                {param.field && (
                  <Typography variant='caption' color='textSubdued' data-testid='filter-connection' noWrap>
                    {param.sourceName ?? param.connectionId}
                  </Typography>
                )}
                <ParamInput
                  param={param}
                  value={shown[param.name] ?? ''}
                  onChange={(value) => setDraft((current) => ({ ...current, [param.name]: value }))}
                  onCommit={(value) => apply({ ...applied, [param.name]: value })}
                  connectionId={param.connectionId ?? board.connectionId}
                  scope={param.scope}
                />
              </Stack>
            ))}
          </BoardFiltersStyled>
        )}
        {visible.length === 0 ? (
          <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
            <Typography variant='body2' color='textSubdued'>
              {locales.ai_boards_empty}
            </Typography>
            <AddCard board={board} tabId={active} />
          </Stack>
        ) : (
          <BoardGrid key={active} cards={visible} onCommit={editing ? commit : undefined}>
            {(card) =>
              card.kind ? (
                <TextCard board={board} editing={editing} card={card} />
              ) : (
                <BoardCard
                  board={board}
                  card={card}
                  editing={editing}
                  onFilter={(name, value) => {
                    setDraft((current) => ({ ...current, [name]: value }));
                    apply({ ...applied, [name]: value });
                  }}
                  definitions={definitions}
                  filters={filters}
                  refreshMs={refreshMs}
                />
              )
            }
          </BoardGrid>
        )}
      </BoardCanvasStyled>
    </BoardRootStyled>
  );
}
