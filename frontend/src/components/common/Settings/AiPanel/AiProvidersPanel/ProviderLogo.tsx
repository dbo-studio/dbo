import type { AiProviderType } from '@/types';
import { useTheme } from '@mui/material';
import type { JSX } from 'react';

// Marks come from @lobehub/icons-static-svg (MIT) and live in /public/icons like the connection logos.
// Coloured marks keep their brand palette; monochrome black marks are inverted in dark mode.
const COLORED: ReadonlyArray<AiProviderType['type']> = ['gemini', 'claude_code', 'codex'];

export default function ProviderLogo({
  type,
  size = 24
}: {
  type: AiProviderType['type'];
  size?: number;
}): JSX.Element {
  const theme = useTheme();
  const invert = theme.palette.mode === 'dark' && !COLORED.includes(type);

  return (
    <img
      src={`/icons/${type}.svg`}
      alt=''
      width={size}
      height={size}
      style={{ flexShrink: 0, filter: invert ? 'invert(1)' : undefined }}
    />
  );
}
