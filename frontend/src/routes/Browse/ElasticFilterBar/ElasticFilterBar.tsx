import type { NoSQLFieldInfo } from '@/api/nosql/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { SubmitButtonStyled } from '@/components/base/InlineSqlEditor/InlineBar.styled';
import { elasticQueryOf } from '@/core/db/elasticQuery';
import locales from '@/locales';
import { Autocomplete, Box, TextField } from '@mui/material';
import { type JSX, useState } from 'react';
import { toast } from 'sonner';

type Props = {
  value: string;
  fields: NoSQLFieldInfo[];
  onChange: (text: string) => void;
  onApply: (text: string) => void;
};

/** The last word being typed, when it can still become a field name. */
const LAST_WORD = /(?:^|[\s(!+-])([\w@.]+)$/;

/** One line that takes Lucene syntax (`status:500 AND user:a*`) or Query DSL as JSON. Field names complete as you type. */
export default function ElasticFilterBar({ value, fields, onChange, onApply }: Props): JSX.Element {
  const [open, setOpen] = useState(false);
  const word = value.trimStart().startsWith('{') ? undefined : LAST_WORD.exec(value)?.[1];
  const names = word
    ? fields.filter((f) => f.name.toLowerCase().startsWith(word.toLowerCase()) && f.name !== word).slice(0, 20)
    : [];
  const complete = (name: string): string => `${value.slice(0, value.length - (word?.length ?? 0))}${name}:`;

  const submit = (): void => {
    try {
      elasticQueryOf(value);
    } catch {
      toast.error(locales.es_invalid_json);
      return;
    }
    setOpen(false);
    onApply(value.trim());
  };

  return (
    <Box
      component='form'
      sx={{ display: 'flex', alignItems: 'center', gap: 1, flex: 1, minWidth: 0 }}
      data-testid='elastic-filter-bar'
      onSubmit={(e): void => {
        e.preventDefault();
        submit();
      }}
    >
      <Autocomplete
        freeSolo
        disableClearable
        open={open && names.length > 0}
        onOpen={(): void => setOpen(true)}
        onClose={(): void => setOpen(false)}
        options={names.map((f) => f.name)}
        filterOptions={(options): string[] => options}
        value=''
        inputValue={value}
        onInputChange={(_e, next, reason): void => {
          // "reset" is the widget putting its own value back after a pick; the pick itself is handled below.
          if (reason !== 'reset') onChange(next);
        }}
        onChange={(_e, picked, reason): void => {
          if (reason === 'selectOption') onChange(complete(picked));
        }}
        sx={{ flex: 1, minWidth: 0 }}
        renderInput={(params) => (
          <TextField
            {...params}
            placeholder={locales.es_filter_placeholder}
            onKeyDown={(e): void => {
              // Enter picks the highlighted name when there is one, else it runs the filter.
              const input = e.target as HTMLInputElement;
              if (e.key === 'Enter' && !input.getAttribute('aria-activedescendant')) {
                e.preventDefault();
                e.stopPropagation();
                submit();
              }
            }}
            slotProps={{
              ...params.slotProps,
              htmlInput: { ...params.slotProps.htmlInput, 'aria-label': 'elastic-filter' }
            }}
          />
        )}
      />
      <SubmitButtonStyled variant='contained' type='submit' aria-label={locales.nosql_run} sx={{ ml: 0 }}>
        <CustomIcon type='check' size='s' />
      </SubmitButtonStyled>
    </Box>
  );
}
