import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import type { JSX } from 'react';
import { toast } from 'sonner';
import { useCopyToClipboard } from 'usehooks-ts';
import { QueryErrorMessageStyled, QueryErrorStyled } from './QueryError.styled';

/** What the database answered when a statement failed, in place of the result grid. */
export default function QueryError({ message }: { message: string }): JSX.Element {
  const [, copy] = useCopyToClipboard();

  return (
    <QueryErrorStyled role='alert' data-testid='query-error'>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant='subtitle2' color='error' sx={{ flex: 1 }}>
          {locales.query_failed}
        </Typography>
        <Tooltip title={locales.copy}>
          <IconButton
            aria-label={locales.copy}
            onClick={(): void => void copy(message).then((ok) => ok && toast.success(locales.copied))}
          >
            <CustomIcon type='copy' size='s' />
          </IconButton>
        </Tooltip>
      </Box>
      <QueryErrorMessageStyled>{message}</QueryErrorMessageStyled>
    </QueryErrorStyled>
  );
}
