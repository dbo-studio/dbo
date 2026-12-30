import type { JSX } from 'react';
import StepPanes from '../StepPanes';
import AccountScene from './AccountScene';
import { PreviewStyled } from './AppPreview.styled';
import ChartScene from './ChartScene';
import GridScene from './GridScene';
import PrivacyScene from './PrivacyScene';

/** One small picture per step, drawn with the app's own theme so a new palette repaints it. Decorative. */
export default function AppPreview({ step }: { step: number }): JSX.Element {
  return (
    <PreviewStyled aria-hidden>
      <StepPanes step={step} shift={72}>
        {[
          <GridScene key='welcome' />,
          <ChartScene key='theme' active={step === 1} />,
          <PrivacyScene key='privacy' active={step === 2} />,
          <AccountScene key='account' active={step === 3} />
        ]}
      </StepPanes>
    </PreviewStyled>
  );
}
