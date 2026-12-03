import { Box, Typography, type TypographyProps } from '@mui/material';
import { styled } from '@mui/material/styles';

// Contents flow into ComposerFieldStyled so the chips share a line with the text.
export const ChatContextStyled = styled(Box)(() => ({
  display: 'contents'
}));

export const ChatContextTagsStyled = styled(Box)(() => ({
  display: 'contents'
}));

export const ChatContextItemNameStyled = styled(Typography)<TypographyProps>(() => ({
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minWidth: 0
}));
