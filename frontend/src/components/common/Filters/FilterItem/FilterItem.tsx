import { PgsqlFilterConditions, PgsqlFilterNext } from '@/core/constants';
import { useTabStore } from '@/store/tabStore/tab.store.ts';
import type { EventFor, FilterType } from '@/types';
import { Box, Checkbox, InputBase } from '@mui/material';
import { type JSX, useCallback, useState } from 'react';
import { isEnter } from '@/core/utils/keyboard';

import SelectInput from '@/components/base/SelectInput/SelectInput.tsx';
import { SelectInputOption } from '@/components/base/SelectInput/types.ts';
import locales from '@/locales';
import type { FilterItemProps } from '../types.ts';
import AddFilterButton from './AddFilterButton/AddFilterButton.tsx';
import { FilterItemStyled } from './FilterItem.styled';
import RemoveFilterButton from './RemoveFilterButton/RemoveFilterButton.tsx';

export default function FilterItem({
  filter,
  columns,
  apply,
  operators = PgsqlFilterConditions
}: FilterItemProps): JSX.Element {
  const requires = useCallback(
    (operator: string): boolean => operators.find((c) => c.value === operator)?.requiresValue ?? true,
    [operators]
  );
  const upsertFilters = useTabStore((state) => state.upsertFilters);

  const [currentFilter, setCurrentFilter] = useState<FilterType>({
    index: filter.index,
    column: filter.column,
    operator: filter.operator,
    value: filter.value,
    next: filter.next,
    isActive: filter.isActive
  });
  const [prevFilter, setPrevFilter] = useState(filter);

  if (
    filter.index !== prevFilter.index ||
    filter.column !== prevFilter.column ||
    filter.operator !== prevFilter.operator ||
    filter.value !== prevFilter.value ||
    filter.next !== prevFilter.next ||
    filter.isActive !== prevFilter.isActive
  ) {
    setPrevFilter(filter);
    setCurrentFilter({
      index: filter.index,
      column: filter.column,
      operator: filter.operator,
      value: filter.value,
      next: filter.next,
      isActive: filter.isActive
    });
  }

  const requiresValue = requires(currentFilter.operator);

  const handleChange = useCallback(
    (type: 'column' | 'operator' | 'value' | 'next' | 'isActive', value: string | boolean): FilterType => {
      const operator = type === 'operator' ? (value as string) : currentFilter.operator;
      const newFilter = {
        index: currentFilter.index,
        column: type === 'column' ? (value as string) : currentFilter.column,
        operator,
        value:
          type === 'value'
            ? (value as string | number)
            : type === 'operator' && !requires(operator)
              ? ''
              : currentFilter.value,
        next: type === 'next' ? (value as string) : currentFilter.next,
        isActive: type === 'isActive' ? (value as boolean) : currentFilter.isActive
      };

      setCurrentFilter(newFilter);
      return newFilter;
    },
    [currentFilter, requires]
  );

  const commitValue = (raw: string): FilterType => {
    const next = handleChange('value', raw);
    upsertFilters(next);
    return next;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (isEnter(e)) {
      commitValue(e.currentTarget.value);
      apply();
    }
  };

  return (
    <FilterItemStyled aria-label={'filter-item'} className='filter-item'>
      <Box className='filter-active'>
        <Checkbox
          size='small'
          checked={currentFilter.isActive}
          onChange={(e): void => {
            upsertFilters(handleChange('isActive', e.target.checked));
          }}
        />
      </Box>
      <Box className='filter-column'>
        <SelectInput
          classNamePrefix='filter-select'
          emptylabel={locales.no_column_found}
          value={currentFilter.column}
          disabled={columns.length === 0}
          options={columns.map((c) => ({ value: c.name, label: c.name }))}
          onChange={(e): void =>
            upsertFilters(handleChange('column', (e as unknown as SelectInputOption).value as string))
          }
        />
      </Box>
      <Box
        className='filter-operator'
        sx={{
          mr: 1,
          ml: 1
        }}
      >
        <SelectInput
          classNamePrefix='filter-select'
          value={currentFilter.operator}
          style={{
            minWidth: '120px'
          }}
          options={operators.map((c) => ({ value: c.value, label: c.label }))}
          onChange={(e): void =>
            upsertFilters(handleChange('operator', (e as unknown as SelectInputOption).value as string))
          }
        />
      </Box>
      <Box
        className='filter-value'
        data-testid='filter-value'
        sx={{
          flex: 1,
          mr: 1
        }}
      >
        <InputBase
          margin='none'
          fullWidth
          disabled={!requiresValue}
          value={requiresValue ? currentFilter.value : ''}
          onBlur={(e: EventFor<'input', 'onBlur'>): void => {
            commitValue(e.target.value);
          }}
          onChange={(e: EventFor<'input', 'onChange'>): void => {
            handleChange('value', e.target.value);
          }}
          onKeyDown={handleKeyDown}
        />
      </Box>
      <Box className='filter-next'>
        <SelectInput
          classNamePrefix='filter-select'
          value={currentFilter.next}
          options={PgsqlFilterNext.map((c) => ({ value: c, label: c }))}
          onChange={(e): void =>
            upsertFilters(handleChange('next', (e as unknown as SelectInputOption).value as string))
          }
        />
      </Box>
      <Box
        className='filter-actions'
        sx={{
          ml: 1,
          mr: 1
        }}
      >
        <RemoveFilterButton apply={apply} filter={filter} />
        <AddFilterButton columns={columns} operators={operators} />
      </Box>
    </FilterItemStyled>
  );
}
