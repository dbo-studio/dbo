import type { JSX, ReactElement } from 'react';
import { StepPaneStyled, StepPanesStyled } from './StepPanes.styled';

export type StepPanesProps = {
  step: number;
  /** How far a pane travels while it fades, in px. */
  shift: number;
  children: ReactElement[];
};

/** Every step stays mounted, so the outgoing one can fade out while the next one slides in. */
export default function StepPanes({ step, shift, children }: StepPanesProps): JSX.Element {
  return (
    <StepPanesStyled>
      {children.map((child, index) => (
        <StepPaneStyled key={child.key} active={index === step} offset={Math.sign(index - step) * shift}>
          {child}
        </StepPaneStyled>
      ))}
    </StepPanesStyled>
  );
}
