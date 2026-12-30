import ModalFooter from '@/components/base/Modal/ModalFooter/ModalFooter';
import { variables } from '@/core/theme/variables';
import { alpha, Box, ButtonBase, styled, Typography } from '@mui/material';

/** Fixed size, so the dialog never jumps between steps. */
export const OnboardingShellStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  width: 'min(560px, calc(100vw - 34px))',
  height: 'min(480px, calc(90dvh - 2px))',
  [theme.breakpoints.down('sm')]: { height: 'min(560px, calc(90dvh - 2px))' },
  backgroundColor: theme.palette.background.default
}));

export const OnboardingContentStyled = styled(Box)({ flex: 1, minHeight: 0 });

export const OnboardingBodyStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  padding: theme.spacing(2.5, 2.5, 1)
}));

export const OnboardingFooterStyled = styled(ModalFooter)(({ theme }) => ({
  marginTop: 0,
  padding: theme.spacing(1.5, 2.5, 2)
}));

export const OnboardingProgressStyled = styled(Typography)({ marginRight: 'auto' });

export const EngineListStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(2)
}));

export const PaletteListStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(1)
}));

export const PaletteChipStyled = styled(ButtonBase, {
  shouldForwardProp: (prop) => prop !== 'selected'
})<{ selected: boolean }>(({ theme, selected }) => ({
  height: variables.control + 4,
  gap: theme.spacing(0.75),
  padding: theme.spacing(0, 1.25, 0, 0.75),
  borderRadius: variables.radius.medium,
  border: `1px solid ${selected ? theme.palette.primary.main : theme.palette.divider}`,
  backgroundColor: selected ? alpha(theme.palette.primary.main, 0.08) : 'transparent',
  '&:hover': { borderColor: theme.palette.primary.main },
  '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 }
}));

/** The palette's surface, main and second color, side by side. */
export const PaletteSwatchStyled = styled('span')(({ theme }) => ({
  display: 'flex',
  width: 27,
  height: 14,
  overflow: 'hidden',
  borderRadius: variables.radius.small,
  border: `1px solid ${theme.palette.divider}`,
  '& > span': { flex: 1 }
}));
