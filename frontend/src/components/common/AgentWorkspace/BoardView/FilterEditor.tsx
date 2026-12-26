import { tools } from '@/core/utils';
import api from '@/api';
import type { DashboardType, DashboardFilter } from '@/api/dashboard/types';
import Modal from '@/components/base/Modal/Modal';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import locales from '@/locales';
import { Button, Checkbox, FormControlLabel, Stack, Typography, InputBase } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';
import { boardFilters, filterTargets, sameTarget } from './boardFilters';

const kinds = ['text', 'number', 'date', 'boolean', 'range', 'field'] as const;

type Props = { board: DashboardType; onClose: () => void; onSave: (board: DashboardType) => void };

export default function FilterEditor({ board, onClose, onSave }: Props): JSX.Element {
  const [filters, setFilters] = useState(() => boardFilters(board).map((filter) => ({ ...filter, key: tools.uuid() })));
  const targets = filterTargets(board);
  const { mutate: save, isPending } = useMutation({
    mutationFn: () =>
      api.dashboard.updateFilters(
        board.id,
        filters.map(({ name, type, default: initial, required, targets, tabId }) => ({
          tabId,
          name,
          type,
          default: initial,
          required,
          targets
        }))
      ),
    onSuccess: onSave,
    onError: () => toast.error(locales.dashboard_filter_invalid)
  });
  const change = (index: number, next: Partial<DashboardFilter>) =>
    setFilters((current) => current.map((item, i) => (i === index ? { ...item, ...next } : item)));
  const valid = filters.every(
    (filter, i) =>
      /^[a-zA-Z_]\w{0,99}$/.test(filter.name) &&
      filters.findIndex((other) => other.name === filter.name) === i &&
      filter.targets.length > 0
  );
  return (
    <Modal
      open
      title={locales.dashboard_filters}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button
            variant='contained'
            data-testid='board-filters-save'
            disabled={isPending || !valid}
            onClick={() => save()}
          >
            {locales.save}
          </Button>
        </>
      }
    >
      <Stack spacing={2} data-testid='board-filter-editor'>
        <Typography variant='body2' color='textSecondary'>
          {locales.dashboard_filter_hint}
        </Typography>
        {filters.map((filter, index) => (
          <Stack
            key={filter.key}
            spacing={1}
            data-testid='board-filter'
            sx={{ borderBottom: 1, borderColor: 'divider', pb: 2 }}
          >
            <Stack direction='row' spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <InputBase
                placeholder={locales.name}
                value={filter.name}
                inputProps={{ 'aria-label': locales.name, 'data-testid': 'filter-name', maxLength: 100 }}
                onChange={(event) => change(index, { name: event.target.value })}
              />
              <SelectInput
                testId='filter-type'
                value={filter.type}
                options={kinds.map((value) => ({ label: value, value }))}
                onChange={(option) =>
                  change(index, { type: (option as SelectInputOption).value as DashboardFilter['type'], targets: [] })
                }
              />
              <InputBase
                placeholder={locales.default}
                value={filter.default}
                inputProps={{ 'aria-label': locales.default, 'data-testid': 'filter-default' }}
                onChange={(event) => change(index, { default: event.target.value })}
              />
              <FormControlLabel
                label={locales.dashboard_filter_required}
                control={<Checkbox checked={filter.required} onChange={(_, required) => change(index, { required })} />}
              />
              <Button
                color='error'
                data-testid='remove-filter'
                onClick={() => setFilters((current) => current.filter((_, i) => i !== index))}
              >
                {locales.delete}
              </Button>
            </Stack>
            {board.tabs.length > 1 && (
              <SelectInput
                testId='filter-scope'
                value={filter.tabId ?? 'all'}
                options={[
                  { label: locales.dashboard_filter_all, value: 'all' },
                  ...board.tabs.map((tab) => ({ label: tab.name, value: tab.id }))
                ]}
                onChange={(picked) => {
                  const value = String((picked as SelectInputOption).value);
                  const tabId = value === 'all' ? undefined : value;
                  change(index, {
                    tabId,
                    targets: filter.targets.filter(
                      (item) => !tabId || board.cards.some((card) => card.id === item.cardId && card.tabId === tabId)
                    )
                  });
                }}
              />
            )}
            <Typography variant='caption'>{locales.dashboard_filter_targets}</Typography>
            {targets.map(({ card, param, target }) => {
              const linked = filter.targets.some((item) => sameTarget(item, target));
              const busy = filters.some(
                (other, i) => i !== index && other.targets.some((item) => sameTarget(item, target))
              );
              return (
                <FormControlLabel
                  key={card.id + ':' + param.name}
                  label={card.question?.name + ' · ' + param.name}
                  control={
                    <Checkbox
                      disabled={
                        (!!filter.tabId && filter.tabId !== card.tabId) ||
                        busy ||
                        (!!param.type && param.type !== 'text' && param.type !== filter.type)
                      }
                      checked={linked}
                      onChange={(_, checked) =>
                        change(index, {
                          targets: checked
                            ? [...filter.targets, target]
                            : filter.targets.filter((item) => !sameTarget(item, target))
                        })
                      }
                    />
                  }
                />
              );
            })}
          </Stack>
        ))}
        <Button
          data-testid='add-filter'
          onClick={() =>
            setFilters((current) => [
              ...current,
              { key: tools.uuid(), name: '', type: 'text', default: '', required: false, targets: [] }
            ])
          }
        >
          {locales.dashboard_filter_add}
        </Button>
      </Stack>
    </Modal>
  );
}
