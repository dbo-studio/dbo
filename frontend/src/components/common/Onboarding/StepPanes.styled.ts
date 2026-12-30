import { variables } from '@/core/theme/variables';
import { Box, styled } from '@mui/material';

export const StepPanesStyled = styled(Box)({ position: 'relative', height: '100%', overflow: 'clip' });

// `visibility` keeps hidden steps out of the tab order and the accessibility tree.
export const StepPaneStyled = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'active' && prop !== 'offset'
})<{ active: boolean; offset: number }>(({ active, offset }) => ({
  position: 'absolute',
  inset: 0,
  overflowY: 'auto',
  opacity: active ? 1 : 0,
  visibility: active ? 'visible' : 'hidden',
  transform: `translateX(${offset}px)`,
  // The old step leaves quickly and the new one waits for it, so their texts never sit on top of each other.
  transition: active
    ? `opacity 280ms ease 90ms, transform 420ms ${variables.motion.easing} 60ms, visibility 0s`
    : `opacity 110ms ease, transform 420ms ${variables.motion.easing}, visibility 0s 110ms`
}));
