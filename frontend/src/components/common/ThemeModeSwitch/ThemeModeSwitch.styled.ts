import { variables } from '@/core/theme/variables';
import { alpha, ButtonBase, styled } from '@mui/material';

export const ThemeModeSwitchStyled = styled(ButtonBase, {
  shouldForwardProp: (prop) => prop !== 'dark'
})<{ dark: boolean }>(({ theme, dark }) => ({
  width: 52,
  height: variables.control,
  flexShrink: 0,
  overflow: 'hidden',
  borderRadius: variables.control / 2,
  boxShadow: `inset 0 0 0 1px ${theme.palette.divider}`,
  backgroundColor: alpha(theme.palette.primary.main, 0.14),
  '&:hover': { boxShadow: `inset 0 0 0 1px ${theme.palette.primary.main}` },
  '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
  '& svg': { width: '100%', height: '100%' },
  '& svg *': { transition: 'transform 450ms cubic-bezier(0.3, 1.3, 0.5, 1), opacity 300ms, fill 300ms' },
  '& .orb': { transform: `translateX(${dark ? 40 : 12}px) translateY(12px)` },
  '& .disc': { fill: dark ? theme.palette.text.primary : theme.palette.warning.main },
  // The shadow slides over the sun and leaves a crescent.
  '& .shadow': { transform: dark ? 'translate(4px, -3px)' : 'translate(12px, -10px)' },
  '& .rays': {
    stroke: theme.palette.warning.main,
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    opacity: dark ? 0 : 1,
    transform: dark ? 'rotate(90deg) scale(0.4)' : 'none'
  },
  '& .stars': {
    fill: theme.palette.text.secondary,
    opacity: dark ? 1 : 0,
    transform: dark ? 'none' : 'translateY(8px)'
  },
  '& .cloud': {
    fill: theme.palette.background.default,
    opacity: dark ? 0 : 1,
    transform: dark ? 'translateX(10px)' : 'none'
  }
}));
