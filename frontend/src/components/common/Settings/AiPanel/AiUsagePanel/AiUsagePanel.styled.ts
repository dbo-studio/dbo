import { variables } from '@/core/theme/variables';
import { alpha, Box, Button, styled } from '@mui/material';

export const UsageRootStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  paddingTop: theme.spacing(2),
  paddingBottom: theme.spacing(1)
}));

export const UsageHeaderStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(1.5),
  flexWrap: 'wrap'
}));

export const UsageSegmentGroupStyled = styled(Box)(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  padding: 2,
  borderRadius: theme.shape.borderRadius,
  border: `1px solid ${theme.palette.divider}`,
  backgroundColor: theme.palette.background.paper
}));

export const UsageSegmentButtonStyled = styled(Button, {
  shouldForwardProp: (prop) => prop !== 'active'
})<{ active?: boolean }>(({ theme, active }) => ({
  minWidth: 38,
  padding: theme.spacing(0.25, 1),
  fontSize: variables.fontSize.sm,
  fontWeight: active ? 600 : 500,
  lineHeight: 1.4,
  textTransform: 'none',
  borderRadius: variables.radius.small,
  color: active ? theme.palette.text.primary : theme.palette.text.secondary,
  backgroundColor: active ? alpha(theme.palette.primary.main, 0.14) : 'transparent',
  '&:hover': {
    backgroundColor: active ? alpha(theme.palette.primary.main, 0.18) : theme.palette.action.hover
  }
}));

export const UsageKpiGridStyled = styled(Box)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: theme.spacing(1.5),
  [theme.breakpoints.down('md')]: {
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))'
  },
  [theme.breakpoints.down('sm')]: {
    gridTemplateColumns: '1fr'
  }
}));

export const UsageCardStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1.25),
  padding: theme.spacing(1.75, 2),
  borderRadius: theme.shape.borderRadius,
  border: `1px solid ${theme.palette.divider}`,
  backgroundColor: theme.palette.background.paper,
  minWidth: 0
}));

export const UsageKpiValueStyled = styled(Box)(({ theme }) => ({
  ...theme.typography.h5,
  fontWeight: 700,
  lineHeight: 1.15,
  letterSpacing: '-0.02em',
  fontVariantNumeric: 'tabular-nums'
}));

export const UsageTwoColStyled = styled(Box)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: theme.spacing(1.5),
  [theme.breakpoints.down('md')]: {
    gridTemplateColumns: '1fr'
  }
}));

export const UsageBarTrackStyled = styled(Box)(({ theme }) => ({
  width: '100%',
  height: 5,
  borderRadius: 999,
  backgroundColor: alpha(theme.palette.text.primary, 0.08),
  overflow: 'hidden'
}));

export const UsageBarFillStyled = styled(Box)(() => ({
  height: '100%',
  borderRadius: 999,
  transition: `width ${variables.motion.base} ${variables.motion.easing}`
}));

export const UsageEffortGridStyled = styled(Box)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
  gap: theme.spacing(1.25)
}));

export const UsageEffortTileStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(0.75),
  padding: theme.spacing(1.25, 1.5),
  borderRadius: theme.shape.borderRadius,
  border: `1px solid ${theme.palette.divider}`,
  backgroundColor: alpha(theme.palette.text.primary, 0.02)
}));

export const UsageRecentRowStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(1.5),
  padding: theme.spacing(0.85, 0),
  borderTop: `1px solid ${theme.palette.divider}`,
  '&:first-of-type': {
    borderTop: 'none',
    paddingTop: 0
  },
  '&:last-of-type': {
    paddingBottom: 0
  }
}));
