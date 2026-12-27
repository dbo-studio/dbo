import api from '@/api';
import type { CardClickAction, DashboardFilter, DashboardType, ReportCardType } from '@/api/dashboard/types';
import Modal from '@/components/base/Modal/Modal';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import ResultGrid from '@/components/common/AgentWorkspace/ResultGrid/ResultGrid';
import { questionParams, missingParams } from '@/core/charts/chartSpec';
import locales from '@/locales';
import { Box, Button, Stack, Typography, CircularProgress } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';
import { cardFilters } from '../boardFilters';
import { useSetBoard } from '../useSetBoard';

type Props = {
  board: DashboardType;
  card: ReportCardType;
  definitions: DashboardFilter[];
  columns: string[];
  onClose: () => void;
};
type Choice = { label: string; value: string; action: Omit<CardClickAction, 'column'> };

export default function CardActionDialog({ board, card, columns, definitions, onClose }: Props): JSX.Element {
  const setBoard = useSetBoard(board.connectionId);
  const config = card.clickAction;
  const [column, setColumn] = useState(config?.column ?? card.question.chart.x ?? columns[0] ?? '');
  const [destination, setDestination] = useState(config ? `${config.cardId ?? 0}:${config.param}` : 'none');
  const choices: Choice[] = [];
  for (const filter of definitions) {
    if (filter.tabId && filter.tabId !== card.tabId) continue;
    choices.push({
      value: '0:' + filter.name,
      label: locales.dashboard_click_filter + ' · ' + filter.name,
      action: { kind: 'filter', param: filter.name }
    });
  }
  for (const item of board.cards) {
    if (!item.question) continue;
    for (const param of questionParams(item.question.sql)) {
      choices.push({
        value: item.id + ':' + param.name,
        label: locales.dashboard_click_detail + ' · ' + item.question.name + ' · ' + param.name,
        action: { kind: 'detail', param: param.name, cardId: item.id }
      });
    }
  }
  const chosen = choices.find((option) => option.value === destination);
  const { mutate: save, isPending } = useMutation({
    scope: { id: `board-layout-${board.id}` },
    mutationFn: () =>
      api.dashboard.setCardAction(board.id, card.id, chosen ? { ...chosen.action, column } : { kind: 'none' }),
    onSuccess: (saved) => {
      setBoard(saved);
      onClose();
    },
    onError: () => toast.error(locales.dashboard_click_unavailable)
  });
  return (
    <Modal
      open
      title={locales.dashboard_click}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button
            variant='contained'
            data-testid='save-card-action'
            onClick={() => save()}
            disabled={isPending || (destination !== 'none' && (!chosen || !columns.includes(column)))}
          >
            {locales.save}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        <Typography variant='body2'>{locales.dashboard_click_hint}</Typography>
        <SelectInput
          label={locales.dashboard_click_column}
          testId='card-action-column'
          value={column}
          options={columns.map((name) => ({ value: name, label: name }))}
          onChange={(option) => setColumn(String((option as SelectInputOption).value))}
        />
        <SelectInput
          label={locales.dashboard_click_target}
          testId='card-action-target'
          value={destination}
          options={[{ value: 'none', label: locales.dashboard_click_none }, ...choices]}
          onChange={(option) => setDestination(String((option as SelectInputOption).value))}
        />
      </Stack>
    </Modal>
  );
}

export function CardDetail({
  target,
  param,
  value,
  definitions,
  values,
  onClose
}: {
  target: ReportCardType;
  param: string;
  value: string;
  definitions: DashboardFilter[];
  values: Record<string, string>;
  onClose: () => void;
}): JSX.Element {
  const report = target.question;
  const resolved = cardFilters(target, definitions, values);
  const params = { ...resolved.params, [param]: value };
  const missing = missingParams(questionParams(report.sql), params);
  const { data, error } = useQuery({
    queryKey: ['question-run', report.id, params],
    queryFn: () => api.question.runQuestion(report.id, params),
    enabled: !missing.length,
    retry: false
  });
  return (
    <Modal open title={report.name} onClose={onClose} footer={<Button onClick={onClose}>{locales.close}</Button>}>
      <Stack data-testid='card-detail' spacing={2}>
        <Typography variant='caption'>
          {param} = {value}
        </Typography>
        {missing.length ? (
          <Typography>{locales.dashboard_filter_needed.replace('{names}', missing.join(', '))}</Typography>
        ) : error ? (
          <Typography color='error'>{error.message}</Typography>
        ) : data ? (
          <Box sx={{ height: 360 }}>
            <ResultGrid
              result={{
                id: String(report.id),
                title: report.name,
                sql: report.sql,
                rows: data.rows,
                columns: data.columns?.map((item) => item.name)
              }}
              showQuery={false}
            />
          </Box>
        ) : (
          <CircularProgress size={18} />
        )}
      </Stack>
    </Modal>
  );
}
