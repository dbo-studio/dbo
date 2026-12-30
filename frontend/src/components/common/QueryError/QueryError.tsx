import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { Box, Button, IconButton, Tooltip, Typography } from '@mui/material';
import type { JSX } from 'react';
import { toast } from 'sonner';
import { useCopyToClipboard } from 'usehooks-ts';
import { QueryErrorMessageStyled, QueryErrorStyled } from './QueryError.styled';

type QueryErrorProps = {
  message: string;
  /** The line the error is on, and how to go there; left out when there is no text to go to. */
  line?: number;
  onLocate?: () => void;
};

/** What the database answered when a statement failed, in place of the result grid. */
export default function QueryError({ message, line, onLocate }: QueryErrorProps): JSX.Element {
  const [, copy] = useCopyToClipboard();

  return (
    <QueryErrorStyled role='alert' data-testid='query-error'>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant='subtitle2' color='error' sx={{ flex: 1 }}>
          {locales.query_failed}
        </Typography>
        {onLocate && (
          <Button data-testid='query-error-locate' onClick={onLocate}>
            {locales.query_error_locate.replace('{n}', String(line))}
          </Button>
        )}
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
