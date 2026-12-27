import api from '@/api';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import type { QuestionParam } from '@/core/charts/chartSpec';
import locales from '@/locales';
import { Box, InputBase, Stack } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { isEnter } from '@/core/utils/keyboard';

const selectedFields = (value: string): string[] => {
  if (!value.startsWith('@in:')) return value ? [value] : [];
  try {
    const items: unknown = JSON.parse(value.slice(4));
    if (Array.isArray(items) && items.every((item) => typeof item === 'string')) return items;
  } catch {
    return [];
  }
  return [];
};

type ParamInputProps = {
  param: QuestionParam;
  value: string;
  onChange: (value: string) => void;
  /** Text is applied on Enter or blur; picks apply at once. */
  onCommit: (value: string) => void;
  connectionId: number;
  scope?: { database?: string; schema?: string };
  /** Fetch a field filter's values for a dropdown. Off where there is no session to ask with. */
  lookup?: boolean;
  publicValues?: { token: string; password: string };
};

/** One {{filter}} of a report, drawn for its type: text, number, date, true/false, a low..high range, or a column's values. */
export default function ParamInput({
  param,
  value,
  onChange,
  onCommit,
  connectionId,
  scope,
  publicValues,
  lookup = true
}: ParamInputProps): JSX.Element {
  const testId = `param-${param.name}`;
  const { data: fieldValues } = useQuery({
    queryKey: publicValues
      ? ['shared-values', publicValues.token, param.name]
      : ['question-field-values', connectionId, scope, param.field],
    gcTime: publicValues ? 0 : undefined,
    queryFn: () =>
      publicValues
        ? api.dashboard.sharedValues(publicValues.token, publicValues.password, param.name)
        : api.question.getFieldValues({ connectionId, field: param.field as string, ...scope }),
    enabled: lookup && param.type === 'field' && (!!publicValues || !!param.field)
  });

  const pick = (options: SelectInputOption[], emptylabel: string): JSX.Element => (
    <Box sx={{ minWidth: 180 }}>
      <SelectInput
        testId={testId}
        emptylabel={emptylabel}
        value={value}
        options={options}
        onChange={(picked) => {
          const next = ((picked as SelectInputOption | null)?.value as string | undefined) ?? '';
          onChange(next);
          onCommit(next);
        }}
      />
    </Box>
  );

  const text = (props: {
    type?: string;
    current: string;
    set: (next: string) => void;
    label: string;
    id: string;
  }): JSX.Element => (
    <InputBase
      type={props.type}
      placeholder={props.label}
      value={props.current}
      onChange={(event) => props.set(event.target.value)}
      onBlur={() => onCommit(value)}
      onKeyDown={(event) => isEnter(event) && onCommit(value)}
      inputProps={{ 'aria-label': props.label, 'data-testid': props.id }}
    />
  );

  switch (param.type) {
    case 'field':
      // Without a lookup there is nothing to pick from: the value is typed, empty meaning any.
      if (!lookup) return text({ current: value, set: onChange, label: param.name, id: testId });

      return (
        <Box sx={{ minWidth: 180, maxWidth: 420 }}>
          <SelectInput
            isMulti
            testId={testId}
            emptylabel={param.name}
            value={selectedFields(value)}
            options={(fieldValues ?? []).map((item) => ({ value: item, label: item }))}
            onChange={(options) => {
              const items = Array.isArray(options)
                ? options.map((option: SelectInputOption) => String(option.value))
                : [];
              const next =
                items.length === 0
                  ? ''
                  : items.length === 1 && items[0] && !items[0].startsWith('@in:')
                    ? items[0]
                    : '@in:' + JSON.stringify(items);
              onChange(next);
              onCommit(next);
            }}
          />
        </Box>
      );
    case 'boolean':
      return pick(
        [
          { value: 'true', label: locales.param_true },
          { value: 'false', label: locales.param_false }
        ],
        param.name
      );
    case 'range': {
      const presets = [
        { value: '@last7', label: locales.param_last_week },
        { value: '@last30', label: locales.param_last_month },
        { value: '@month', label: locales.param_current_month },
        { value: '@quarter', label: locales.param_last_quarter }
      ];
      const relative = presets.some((item) => item.value === value);
      const [low = '', high = ''] = relative ? [] : value.split('..');
      const join = (nextLow: string, nextHigh: string): void =>
        onChange(nextLow || nextHigh ? `${nextLow}..${nextHigh}` : '');

      return (
        <Stack direction='row' spacing={0.5} data-testid={testId}>
          <SelectInput
            testId={testId + '-preset'}
            value={relative ? value : 'custom'}
            options={[{ value: 'custom', label: locales.param_custom_range }, ...presets]}
            onChange={(picked) => {
              const option = (picked as SelectInputOption).value;
              const next = option === 'custom' ? '' : String(option);
              onChange(next);
              onCommit(next);
            }}
          />
          {!relative && (
            <>
              {text({ current: low, set: (next) => join(next, high), label: `${param.name} ≥`, id: `${testId}-low` })}
              {text({ current: high, set: (next) => join(low, next), label: `${param.name} ≤`, id: `${testId}-high` })}
            </>
          )}
        </Stack>
      );
    }
    case 'date': {
      // A date picks a whole value, so it applies like a pick.
      return (
        <InputBase
          type='date'
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            onCommit(event.target.value);
          }}
          inputProps={{ 'aria-label': param.name, 'data-testid': testId }}
        />
      );
    }
    default:
      return text({
        type: param.type === 'number' ? 'number' : undefined,
        current: value,
        set: onChange,
        label: param.name,
        id: testId
      });
  }
}
