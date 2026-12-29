import { Box, Tooltip } from '@mui/material';
import { Info } from 'lucide-react';
import type { JSX } from 'react';

type InfoTooltipProps = {
  title: string;
  tone?: 'muted' | 'warning';
  testId?: string;
};

/** Compact info icon that keeps explanatory copy out of the layout until hovered or focused. */
export default function InfoTooltip({ title, tone = 'muted', testId }: InfoTooltipProps): JSX.Element {
  return (
    <Tooltip
      title={title}
      arrow
      enterTouchDelay={0}
      slotProps={{ tooltip: { sx: { maxWidth: 320, lineHeight: 1.45 } } }}
    >
      <Box
        component='span'
        role='img'
        tabIndex={0}
        aria-label={title}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          color: tone === 'warning' ? 'warning.main' : 'text.secondary',
          cursor: 'help',
          flexShrink: 0,
          '&:hover, &:focus-visible': {
            color: tone === 'warning' ? 'warning.dark' : 'text.primary',
            outline: 'none'
          }
        }}
      >
        <Info size={14} strokeWidth={1.75} />
      </Box>
    </Tooltip>
  );
}
