import type { InputBaseProps } from '@mui/material';
import type { ReactNode } from 'react';

export interface FieldInputProps extends InputBaseProps {
  label?: ReactNode;
  helpertext?: string | undefined;
  /** Helper color: error (default), success, or muted for plain hints. */
  helpertone?: 'error' | 'success' | 'muted';
  typelabel?: string;
  mb?: number;
}
