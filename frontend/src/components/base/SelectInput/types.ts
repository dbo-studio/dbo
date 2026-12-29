import { OnChangeValue, type FormatOptionLabelMeta, type MenuPlacement } from 'react-select';
import type { ReactNode } from 'react';

export type SelectInputOption = {
  [x: string]: unknown;
  value: unknown;
  label: string;
  fkValues?: Record<string, string>;
};

export type SelectInputProps = {
  disabled?: boolean;
  label?: ReactNode;
  helpertext?: string | undefined;
  value?: string | string[];
  emptylabel?: string;
  error?: boolean;
  options: SelectInputOption[];
  onChange: (value: OnChangeValue<SelectInputOption, boolean>) => void;
  isMulti?: boolean;
  style?: React.CSSProperties;
  formatOptionLabel?: (option: SelectInputOption, meta: FormatOptionLabelMeta<SelectInputOption>) => ReactNode;
  onMenuOpen?: () => void;
  menuPlacement?: MenuPlacement;
  testId?: string;
  classNamePrefix?: string;
};
