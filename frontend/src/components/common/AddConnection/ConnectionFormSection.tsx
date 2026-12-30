import { Box, Typography } from '@mui/material';
import type { JSX, ReactNode } from 'react';

type Props = {
  title: string;
  /** Sits at the end of the title row, e.g. the Manual / Connection string switch. */
  action?: ReactNode;
  children: ReactNode;
};

/** A titled group of form fields; keeps long forms scannable. */
export default function ConnectionFormSection({ title, action, children }: Props): JSX.Element {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', mt: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 24, mb: 1 }}>
        <Typography variant='body2' color='textTitle' sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        {action}
      </Box>
      {children}
    </Box>
  );
}
