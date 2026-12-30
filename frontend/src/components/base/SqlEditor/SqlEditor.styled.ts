import { variables } from '@/core/theme/variables';
import { Box, ButtonBase, styled } from '@mui/material';

export const SqlEditorStyled = styled(Box)({ position: 'relative', width: '100%', height: '100%' });

/** How many problems the text has, over the bottom corner of the editor. */
export const ProblemCountStyled = styled(ButtonBase, {
  shouldForwardProp: (prop) => prop !== 'tone'
})<{ tone: 'error' | 'warning' }>(({ theme, tone }) => ({
  position: 'absolute',
  right: theme.spacing(2),
  bottom: theme.spacing(0.5),
  gap: theme.spacing(0.75),
  height: variables.control,
  padding: theme.spacing(0, 1),
  borderRadius: variables.radius.small,
  border: `1px solid ${theme.palette.divider}`,
  background: theme.palette.background.default,
  color: theme.palette.text.secondary,
  fontSize: variables.fontSize.sm,
  '&::before': {
    content: '""',
    width: 7,
    height: 7,
    borderRadius: '50%',
    background: theme.palette[tone].main
  },
  '&:hover': { color: theme.palette.text.primary },
  '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 1 }
}));
