import { plotHeight } from '../BoardGrid';
import { useTabStore } from '@/store/tabStore/tab.store';
import { useCanReports } from '@/hooks/useFeaturePermissions';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import api from '@/api';
import { cardFilters } from '../boardFilters';
import type { ReportCardType, DashboardType, DashboardFilter } from '@/api/dashboard/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import ChartView from '@/components/common/ChartView/ChartView';
import { missingParams, questionParams } from '@/core/charts/chartSpec';
import { toCsv } from '@/core/utils/csv';
import { tools } from '@/core/utils';
import locales from '@/locales';
import { Box, CircularProgress, IconButton, Tooltip, Typography, useTheme } from '@mui/material';
import { toast } from 'sonner';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toPng } from 'html-to-image';
import CardActionDialog, { CardDetail } from './CardActionDialog';
import { useState, useRef, type JSX } from 'react';
import { useSetBoard } from '../useSetBoard';
import { BoardCardHeadStyled, BoardCardRootStyled } from './BoardCard.styled';

/** How long a card's result is reused before opening the board runs it again. */
const RESULT_TTL_MS = 5 * 60_000;

export default function BoardCard({
  board,
  card,
  editing,
  onFilter,
  definitions,
  filters,
  refreshMs
}: {
  board: DashboardType;
  card: ReportCardType;
  editing: boolean;
  onFilter: (key: string, value: string) => void;
  definitions: DashboardFilter[];
  filters: Record<string, string>;
  refreshMs: number;
}): JSX.Element {
  const theme = useTheme();
  const canOpen = useCanReports() && board.connectionId === card.question.connectionId;
  const openReport = (): void => {
    useTabStore.getState().addQuestionTab({ id: card.question.id, name: card.question.name });
    useSettingStore.getState().updateUI({ agentWorkspaceOpen: false });
  };
  const chartRef = useRef<HTMLDivElement>(null);
  const sourceName = useConnectionStore(
    (state) => state.connections?.find((c) => Number(c.id) === card.question.connectionId)?.name
  );
  const setBoard = useSetBoard(board.connectionId);
  const { params, required } = cardFilters(card, definitions, filters);
  const missing = required.length ? required : missingParams(questionParams(card.question.sql), params);
  const { data, error, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: ['question-run', card.question.id, params],
    queryFn: () => api.question.runQuestion(card.question.id, params),
    enabled: missing.length === 0,
    staleTime: RESULT_TTL_MS,
    // React Query skips interval runs while the window is hidden.
    refetchInterval: refreshMs || false
  });
  const columns = data ? (data.columns?.map((column) => column.name) ?? Object.keys(data.rows[0] ?? {})) : [];
  const [configuring, setConfiguring] = useState(false);
  const [detail, setDetail] = useState<{ target: ReportCardType; param: string; value: string }>();
  const action = card.clickAction;
  const pick = (row: Record<string, unknown>): void => {
    if (!action || !row) return;
    const raw = row[action.column];
    if ((typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') || raw === '') {
      toast.error(locales.dashboard_click_unavailable);
      return;
    }
    const value = String(raw);
    if (action.kind === 'filter') {
      const filter = definitions.find(
        (item) => item.name === action.param && (!item.tabId || item.tabId === card.tabId)
      );
      if (!filter) {
        toast.error(locales.dashboard_click_unavailable);
        return;
      }
      onFilter(
        action.param,
        filter.type === 'field' && value.startsWith('@in:') ? '@in:' + JSON.stringify([value]) : value
      );
      return;
    }
    const target = board.cards.find((item) => item.id === action.cardId);
    if (
      !target?.question ||
      !canOpen ||
      !questionParams(target.question.sql).some((item) => item.name === action.param)
    ) {
      toast.error(locales.dashboard_click_unavailable);
      return;
    }
    setDetail({ target, param: action.param, value });
  };

  const exportPng = async (): Promise<void> => {
    if (!chartRef.current) return;
    const link = document.createElement('a');
    link.href = await toPng(chartRef.current, { backgroundColor: theme.palette.background.paper });
    link.download = `${card.question.name}.png`;
    link.click();
  };
  const { mutate: resize } = useMutation({
    mutationFn: () => api.dashboard.resizeCard(board.id, card.id, card.width === 2 ? 1 : 2),
    onSuccess: setBoard
  });
  const { mutate: duplicate, isPending: copying } = useMutation({
    mutationFn: () => api.dashboard.pinToDashboard(board.id, card.question.id, card.id, card.tabId),
    onSuccess: setBoard
  });
  const { mutate: unpin } = useMutation({
    mutationFn: () => api.dashboard.unpinCard(board.id, card.id),
    onSuccess: setBoard
  });

  return (
    <BoardCardRootStyled
      data-testid='ai-board-card'
      data-width={card.width}
      data-card={card.question.name}
      editing={editing}
    >
      <BoardCardHeadStyled>
        {editing && (
          <IconButton
            aria-label={locales.dashboard_card_move}
            sx={{ cursor: 'grab', touchAction: 'none' }}
            className='board-drag'
            data-testid='ai-board-card-drag'
          >
            <CustomIcon type='grid' size='xs' />
          </IconButton>
        )}
        <Typography
          component='button'
          type='button'
          disabled={!canOpen}
          onClick={openReport}
          data-testid='board-open-report'
          variant='subtitle2'
          noWrap
          sx={{
            flex: 1,
            minWidth: 0,
            textAlign: 'left',
            border: 0,
            background: 'none',
            color: 'text.primary',
            p: 0,
            cursor: canOpen ? 'pointer' : 'default',
            '&:hover': { textDecoration: canOpen ? 'underline' : 'none' }
          }}
        >
          {card.question.name}
        </Typography>
        <Typography variant='caption' color='textSubdued' data-testid='card-connection' noWrap>
          {sourceName ?? card.question.connectionId}
        </Typography>
        {isFetching && <CircularProgress aria-label={locales.loading} size={12} />}
        {data && !editing && (
          <>
            <Typography variant='caption' color='textSubdued' data-testid='ai-board-card-updated'>
              {new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Typography>
            <Tooltip title={locales.dashboard_card_csv}>
              <IconButton
                onClick={() =>
                  tools.fileDownload(
                    new Blob([toCsv(columns, data.rows)], { type: 'text/csv' }),
                    `${card.question.name}.csv`
                  )
                }
                data-testid='ai-board-card-csv'
              >
                <CustomIcon type='sheet' size='xs' />
              </IconButton>
            </Tooltip>
            <Tooltip title={locales.dashboard_card_png}>
              <IconButton onClick={() => void exportPng()} data-testid='ai-board-card-png'>
                <CustomIcon type='download' size='xs' />
              </IconButton>
            </Tooltip>
          </>
        )}
        <Tooltip title={locales.dashboard_card_refresh}>
          <IconButton onClick={() => void refetch()} data-testid='ai-board-card-refresh'>
            <CustomIcon type='refresh' size='xs' />
          </IconButton>
        </Tooltip>
        {editing && (
          <>
            <Tooltip title={locales.dashboard_click}>
              <IconButton
                aria-label={locales.dashboard_click}
                data-testid='board-click-editor'
                onClick={() => setConfiguring(true)}
              >
                <CustomIcon type='settings' size='xs' />
              </IconButton>
            </Tooltip>
            <Tooltip title={card.width === 2 ? locales.ai_board_narrow : locales.ai_board_wide}>
              <IconButton onClick={() => resize()} data-testid='ai-board-card-resize'>
                <CustomIcon type={card.width === 2 ? 'collapse' : 'expand'} size='xs' />
              </IconButton>
            </Tooltip>
            <Tooltip title={locales.duplicate}>
              <IconButton
                disabled={copying}
                aria-label={locales.duplicate}
                onClick={() => duplicate()}
                data-testid='board-duplicate-card'
              >
                <CustomIcon type='copy' size='xs' />
              </IconButton>
            </Tooltip>
            <Tooltip title={locales.ai_board_unpin}>
              <IconButton onClick={() => unpin()} data-testid='ai-board-card-unpin'>
                <CustomIcon type='close' size='xs' />
              </IconButton>
            </Tooltip>
          </>
        )}
      </BoardCardHeadStyled>
      {configuring && (
        <CardActionDialog
          board={board}
          card={card}
          definitions={definitions}
          columns={columns}
          onClose={() => setConfiguring(false)}
        />
      )}
      {detail && (
        <CardDetail
          key={detail.target.id + ':' + detail.param + ':' + detail.value}
          {...detail}
          values={filters}
          definitions={definitions}
          onClose={() => setDetail(undefined)}
        />
      )}
      {missing.length > 0 ? (
        <Typography variant='caption' color='textSubdued' data-testid='ai-board-card-needs-filter'>
          {locales.dashboard_filter_needed.replace('{names}', missing.join(', '))}
        </Typography>
      ) : error ? (
        <Typography variant='caption' color='error' data-testid='ai-board-card-error'>
          {error.message}
        </Typography>
      ) : data ? (
        <Box ref={chartRef}>
          <ChartView
            onPick={!editing && action ? pick : undefined}
            rows={data.rows}
            columns={columns}
            spec={card.question.chart}
            height={plotHeight(card.h)}
          />
        </Box>
      ) : (
        <CircularProgress aria-label={locales.loading} size={16} />
      )}
    </BoardCardRootStyled>
  );
}
