import { variables } from '@/core/theme/variables';
import { alpha, Box, keyframes, styled } from '@mui/material';

export const PreviewStyled = styled(Box)(({ theme }) => ({
  flexShrink: 0,
  height: 168,
  overflow: 'hidden',
  fontSize: variables.fontSize.xs,
  color: theme.palette.text.primary,
  borderBottom: `1px solid ${theme.palette.divider}`,
  userSelect: 'none',
  [theme.breakpoints.down('sm')]: { height: 136 }
}));

export const SceneStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'columns' })<{ columns?: string }>(
  ({ theme, columns }) => ({
    display: 'grid',
    gridTemplateColumns: columns ?? '136px minmax(0, 1fr)',
    height: '100%',
    overflow: 'hidden',
    '& > *': { minWidth: 0 },
    [theme.breakpoints.down('sm')]: { gridTemplateColumns: columns ?? '96px minmax(0, 1fr)' }
  })
);

export const PreviewTreeStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(0.25),
  padding: theme.spacing(1),
  borderRight: `1px solid ${theme.palette.divider}`,
  backgroundColor: theme.palette.background.paper
}));

export const PreviewTableStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'selected' })<{
  selected: boolean;
}>(({ theme, selected }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(0.75),
  padding: theme.spacing(0.5, 0.75),
  borderRadius: variables.radius.small,
  '& svg': { flexShrink: 0 },
  color: selected ? theme.palette.primary.main : theme.palette.text.secondary,
  backgroundColor: selected ? alpha(theme.palette.primary.main, 0.12) : 'transparent'
}));

export const PreviewSqlStyled = styled(Box)(({ theme }) => ({
  padding: theme.spacing(1.25, 1.5),
  fontFamily: 'monospace',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  borderBottom: `1px solid ${theme.palette.divider}`
}));

export const PreviewKeywordStyled = styled('span')(({ theme }) => ({ color: theme.palette.primary.main }));

export const PreviewStringStyled = styled('span')(({ theme }) => ({ color: theme.palette.text.accent }));

export const PreviewGridStyled = styled('table')(({ theme }) => ({
  width: '100%',
  borderCollapse: 'collapse',
  tableLayout: 'fixed',
  'th, td': {
    height: 25,
    padding: theme.spacing(0, 1.5),
    textAlign: 'left',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    borderBottom: `1px solid ${theme.palette.divider}`,
    borderRight: `1px solid ${theme.palette.divider}`
  },
  th: { fontWeight: 600, backgroundColor: theme.palette.background.paper },
  'th:first-of-type, td:first-of-type': { width: 60 },
  'th:last-of-type, td:last-of-type': { textAlign: 'right', borderRight: 0 }
}));

/** Stands in for a value: same width, no content. */
export const PreviewMaskStyled = styled('span')(({ theme }) => ({
  display: 'inline-block',
  maxWidth: '100%',
  height: 10,
  overflow: 'hidden',
  verticalAlign: 'middle',
  borderRadius: variables.radius.small,
  color: 'transparent',
  backgroundColor: theme.palette.divider
}));

export const PreviewCodeStyled = styled('pre')(({ theme }) => ({
  margin: 0,
  padding: theme.spacing(2),
  overflow: 'hidden',
  fontFamily: 'monospace',
  lineHeight: 1.9,
  borderRight: `1px solid ${theme.palette.divider}`,
  [theme.breakpoints.down('sm')]: { padding: theme.spacing(1), lineHeight: 1.7 }
}));

export const ChartStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-end',
  gap: theme.spacing(1.25),
  padding: theme.spacing(2, 2, 0),
  backgroundColor: theme.palette.background.paper
}));

export const ChartMonthStyled = styled(Box)({
  flex: 1,
  display: 'flex',
  alignItems: 'flex-end',
  gap: 2,
  height: '100%'
});

export const ChartBarStyled = styled('span', {
  shouldForwardProp: (prop) => !['share', 'grown', 'order', 'tone'].includes(String(prop))
})<{ share: number; grown: boolean; order: number; tone: 'primary' | 'secondary' }>(
  ({ theme, share, grown, order, tone }) => ({
    flex: 1,
    height: `${share}%`,
    borderRadius: '2px 2px 0 0',
    backgroundColor: theme.palette[tone].main,
    transformOrigin: 'bottom',
    transform: grown ? 'none' : 'scaleY(0)',
    transition: `transform 480ms ${variables.motion.easing} ${120 + order * 35}ms`
  })
);

export const SceneCaptionStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'inset' })<{ inset?: boolean }>(
  ({ theme, inset }) => ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(0.75),
    height: inset ? 36 : 26,
    flexShrink: 0,
    padding: theme.spacing(0, inset ? 1.5 : 0.75),
    fontWeight: 600,
    whiteSpace: 'nowrap',
    borderBottom: inset ? `1px solid ${theme.palette.divider}` : 0
  })
);

export const UsageRowStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(0.5),
  padding: theme.spacing(0.25, 0.75),
  color: theme.palette.text.secondary,
  [theme.breakpoints.down('sm')]: { gap: theme.spacing(0.25) }
}));

export const UsageBarStyled = styled('span', { shouldForwardProp: (prop) => prop !== 'share' })<{ share: number }>(
  ({ theme, share }) => ({
    height: 6,
    borderRadius: variables.radius.small,
    background: theme.palette.divider,
    position: 'relative',
    overflow: 'hidden',
    '&::after': {
      content: '""',
      position: 'absolute',
      inset: 0,
      borderRadius: variables.radius.small,
      backgroundColor: theme.palette.primary.main,
      transform: `translateX(${share - 100}%)`,
      transition: `transform 480ms ${variables.motion.easing} 100ms`
    }
  })
);

export const AccountSceneStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(2),
  height: '100%',
  backgroundColor: theme.palette.background.paper
}));

export const BrowserStyled = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(0.75),
  width: 168,
  paddingBottom: theme.spacing(1),
  overflow: 'hidden',
  borderRadius: variables.radius.medium,
  border: `1px solid ${theme.palette.divider}`,
  backgroundColor: theme.palette.background.default,
  [theme.breakpoints.down('sm')]: { width: 136 }
}));

export const BrowserBarStyled = styled(Box)(({ theme }) => ({
  padding: theme.spacing(0.5, 1),
  textAlign: 'center',
  color: theme.palette.text.secondary,
  borderBottom: `1px solid ${theme.palette.divider}`
}));

export const BrowserFieldStyled = styled(Box)(({ theme }) => ({
  margin: theme.spacing(0, 1),
  textAlign: 'center',
  lineHeight: '20px',
  borderRadius: variables.radius.small,
  border: `1px solid ${theme.palette.divider}`
}));

const travel = keyframes`
  to { background-position-x: 10px; }
`;

/** A dotted line whose dots run from the browser to the app. */
export const LinkStyled = styled(Box, { shouldForwardProp: (prop) => prop !== 'moving' })<{ moving: boolean }>(
  ({ theme, moving }) => ({
    width: 80,
    height: 4,
    backgroundImage: `radial-gradient(circle, ${theme.palette.primary.main} 1.5px, transparent 2px)`,
    backgroundSize: '10px 4px',
    animation: moving ? `${travel} 700ms linear infinite` : 'none',
    [theme.breakpoints.down('sm')]: { width: 50 }
  })
);

export const LogoStyled = styled('img')({ width: 64, height: 64 });
