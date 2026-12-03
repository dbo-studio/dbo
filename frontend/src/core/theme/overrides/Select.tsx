import type { Components, Theme } from '@mui/material/styles';
import { variables } from '../variables';

export default function Select(theme: Theme): Components {
  return {
    MuiSelect: {
      styleOverrides: {
        root: {
          background: theme.palette.background.default,
          height: variables.control
        },
        // Same single-line centring as the text input; MUI's own select min-height pins the text to the top.
        select: {
          '&&': { padding: 0, paddingRight: 24, height: '100%', minHeight: 0, lineHeight: 1 },
          display: 'flex',
          alignItems: 'center',
          boxSizing: 'border-box'
        }
      }
    }
  };
}
