import type { BoardTextType } from '@/api/dashboard/types';
import AppMarkdown from '@/components/base/AppMarkdown/AppMarkdown';
import { Box, Typography } from '@mui/material';
import type { JSX } from 'react';

export default function BoardText({ kind, content }: BoardTextType): JSX.Element {
  return (
    <Box
      sx={{
        minHeight: 0,
        flex: 1,
        overflow: 'auto',
        overflowWrap: 'anywhere',
        '& > :first-child': { mt: 0 },
        '& > :last-child': { mb: 0 },
        '& pre': { whiteSpace: 'pre-wrap' }
      }}
      data-testid='board-text'
    >
      {kind === 'heading' ? (
        <Typography variant='h6' component='h2'>
          {content}
        </Typography>
      ) : (
        <AppMarkdown hideImages>{content}</AppMarkdown>
      )}
    </Box>
  );
}
