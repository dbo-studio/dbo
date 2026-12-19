import { useScopedSelectAll } from '@/hooks';
import { Box, Divider, Typography, useTheme } from '@mui/material';
import { type JSX, useId, useRef } from 'react';
import { ModalBodyStyled, ModalStyled, ModalWrapperStyled } from './Modal.styled';
import ModalFooter from './ModalFooter/ModalFooter';
import type { ModalProps } from './types';

export default function Modal({
  open,
  title,
  children,
  footer,
  padding,
  compact,
  size,
  onClose,
  disableEnforceFocus,
  zIndex
}: ModalProps): JSX.Element {
  const theme = useTheme();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  useScopedSelectAll(containerRef, open);

  return (
    <ModalStyled
      open={open}
      onClose={onClose ?? undefined}
      disableEnforceFocus={disableEnforceFocus}
      sx={zIndex ? { zIndex } : undefined}
    >
      <ModalWrapperStyled
        ref={containerRef}
        padding={padding}
        compact={compact}
        size={size}
        role='dialog'
        aria-modal='true'
        aria-labelledby={title ? titleId : undefined}
      >
        {title && (
          <Box
            data-select-all-skip
            sx={{
              mb: theme.spacing(1),
              userSelect: 'none'
            }}
          >
            <Typography id={titleId} color={'textTitle'} variant='h6'>
              {title}
            </Typography>
            <Divider />
          </Box>
        )}
        {footer ? (
          <>
            <ModalBodyStyled>{children}</ModalBodyStyled>
            <ModalFooter>{footer}</ModalFooter>
          </>
        ) : (
          children
        )}
      </ModalWrapperStyled>
    </ModalStyled>
  );
}
