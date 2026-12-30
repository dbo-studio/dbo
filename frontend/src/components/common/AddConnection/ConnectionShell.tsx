import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import Modal from '@/components/base/Modal/Modal';
import locales from '@/locales';
import { Box, IconButton, Typography } from '@mui/material';
import type { JSX, ReactNode } from 'react';

type Props = {
  open: boolean;
  title: string;
  engine?: { name: string; logo: keyof typeof IconTypes };
  /** The engine picker; omitted when the engine is already fixed (edit, duplicate). */
  rail?: ReactNode;
  onClose: () => void;
  children: ReactNode;
};

/** Shared frame of New / Edit connection: header on top, optional engine rail, form on the right. */
export default function ConnectionShell({ open, title, engine, rail, onClose, children }: Props): JSX.Element {
  return (
    <Modal open={open} size={rail ? 'xl' : 'lg'} padding='0' compact={!rail}>
      <Box
        sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: rail ? 'min(640px, 88dvh)' : undefined }}
      >
        <Box
          sx={(theme) => ({
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            px: 2,
            py: 1,
            borderBottom: `1px solid ${theme.palette.divider}`
          })}
        >
          <Typography component='h2' variant='h6' color='textTitle' noWrap sx={{ flex: 1, minWidth: 0 }}>
            {title}
          </Typography>
          <IconButton aria-label={locales.close} onClick={onClose} data-testid='connection-dialog-close'>
            <CustomIcon type='close' size='s' />
          </IconButton>
        </Box>
        <Box
          sx={(theme) => ({
            flex: 1,
            minHeight: 0,
            display: 'flex',
            [theme.breakpoints.down('md')]: { flexDirection: 'column' }
          })}
        >
          {rail}
          <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', p: 2, gap: 1.5 }}>
            {engine && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <CustomIcon type={engine.logo} size='m' />
                <Typography variant='subtitle2' color='textTitle'>
                  {engine.name}
                </Typography>
              </Box>
            )}
            {children}
          </Box>
        </Box>
      </Box>
    </Modal>
  );
}
