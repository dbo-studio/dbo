import type { JSX } from 'react';
import { Toaster as Sonner } from 'sonner';
import { ToasterRootStyled } from './Toaster.styled';

// Clears the bars at the bottom of the window, so a toast never covers the grid's buttons:
// status bar + app footer on desktop, status bar + tab bar on mobile.
const DESKTOP_OFFSET = { bottom: 64 };
const MOBILE_OFFSET = { bottom: 'calc(104px + env(safe-area-inset-bottom))' };

/** App toasts, dressed in the theme (see Toaster.styled.ts). */
export default function Toaster(): JSX.Element {
  return (
    <ToasterRootStyled>
      <Sonner
        position='bottom-center'
        offset={DESKTOP_OFFSET}
        mobileOffset={MOBILE_OFFSET}
        duration={5000}
        closeButton
        toastOptions={{ unstyled: true }}
      />
    </ToasterRootStyled>
  );
}
