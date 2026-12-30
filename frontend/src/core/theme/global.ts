import type { Interpolation, Theme } from '@mui/material';
import { scrollbarStyles } from './scrollbar';

export const globalStyles = (theme: Theme): Interpolation<Theme> => {
  return {
    html: {
      overscrollBehavior: 'none',
      height: '100%',
      colorScheme: theme.palette.mode
    },
    '@media (prefers-reduced-motion: reduce)': {
      '*:not(.MuiCircularProgress-root, .MuiCircularProgress-svg, .MuiCircularProgress-circle), *::before, *::after': {
        animation: 'none !important',
        transition: 'none !important'
      }
    },
    '@media (forced-colors: active)': {
      ':focus-visible': {
        outline: '2px solid Highlight !important'
      },
      '.MuiChip-root, .MuiButtonBase-root': {
        border: '1px solid ButtonText'
      }
    },
    // revealTheme draws the change itself, so the browser's default cross-fade is off.
    '::view-transition-old(root), ::view-transition-new(root)': {
      animation: 'none',
      mixBlendMode: 'normal'
    },
    '#root': {
      height: '100%'
    },
    '.select-none': {
      userSelect: 'none',
      WebkitUserSelect: 'none',
      msUserSelect: 'none',
      MozUserSelect: 'none'
    },
    '.select-text': {
      userSelect: 'text',
      WebkitUserSelect: 'text',
      msUserSelect: 'text',
      MozUserSelect: 'text'
    },
    ...scrollbarStyles(theme)
  };
};
