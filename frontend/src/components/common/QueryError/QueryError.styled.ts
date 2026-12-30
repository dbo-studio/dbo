import { Box, styled } from '@mui/material';

export const QueryErrorStyled = styled(Box)(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  overflow: 'auto',
  padding: theme.spacing(1.5, 2)
}));

export const QueryErrorMessageStyled = styled('pre')(({ theme }) => ({
  margin: theme.spacing(0.5, 0, 0),
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  userSelect: 'text',
  fontFamily: 'monospace',
  fontSize: theme.typography.body2.fontSize,
  color: theme.palette.text.text
}));
