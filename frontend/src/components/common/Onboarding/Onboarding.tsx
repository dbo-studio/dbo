import AccountStep from '@/components/common/Account/AccountStep/AccountStep';
import Modal from '@/components/base/Modal/Modal';
import locales from '@/locales';
import { Box, Button, Typography } from '@mui/material';
import { type JSX, useEffect, useState } from 'react';
import AppPreview from './AppPreview/AppPreview';
import {
  OnboardingBodyStyled,
  OnboardingContentStyled,
  OnboardingFooterStyled,
  OnboardingProgressStyled,
  OnboardingShellStyled
} from './Onboarding.styled';
import PrivacyStep from './PrivacyStep';
import StepPanes from './StepPanes';
import ThemeStep from './ThemeStep';
import WelcomeStep from './WelcomeStep';

export type OnboardingProps = {
  onFinish: () => void;
};

const KEYBOARD_IGNORED = ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'];

const STEPS = [
  { id: 'welcome', title: locales.onboarding_welcome_title, body: locales.onboarding_welcome_body },
  { id: 'theme', title: locales.onboarding_theme_title, body: locales.onboarding_theme_body },
  { id: 'privacy', title: locales.onboarding_privacy_title, body: locales.onboarding_privacy_body },
  { id: 'account', title: locales.onboarding_account_title, body: locales.onboarding_account_body }
];

/** First-run setup: a small picture of the app on top, one short step under it. */
export default function Onboarding({ onFinish }: OnboardingProps): JSX.Element {
  const [step, setStep] = useState(0);
  const last = STEPS.length - 1;

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // A focused control owns Enter and the arrows.
      if (e.target instanceof HTMLElement && KEYBOARD_IGNORED.includes(e.target.tagName)) {
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        setStep((s) => Math.min(s + 1, last));
      } else if (e.key === 'ArrowLeft') {
        setStep((s) => Math.max(s - 1, 0));
      }
    };
    window.addEventListener('keydown', onKey);
    return (): void => window.removeEventListener('keydown', onKey);
  }, [last]);

  return (
    <Modal open padding='0'>
      <OnboardingShellStyled role='dialog' aria-modal='true' aria-label={STEPS[step].title} data-testid='onboarding'>
        <AppPreview step={step} />
        <OnboardingContentStyled>
          <StepPanes step={step} shift={24}>
            {STEPS.map(({ id, title, body }) => (
              <OnboardingBodyStyled key={id}>
                <Box>
                  <Typography variant='h6' color='textTitle'>
                    {title}
                  </Typography>
                  <Typography variant='body2' color='text.secondary'>
                    {body}
                  </Typography>
                </Box>
                {id === 'welcome' && <WelcomeStep />}
                {id === 'theme' && <ThemeStep />}
                {id === 'privacy' && <PrivacyStep />}
                {id === 'account' && <AccountStep onDone={onFinish} />}
              </OnboardingBodyStyled>
            ))}
          </StepPanes>
        </OnboardingContentStyled>
        <OnboardingFooterStyled>
          <OnboardingProgressStyled variant='caption' color='text.secondary'>
            {locales.onboarding_step_of.replace('{n}', String(step + 1)).replace('{total}', String(STEPS.length))}
          </OnboardingProgressStyled>
          {step < last && (
            <Button onClick={onFinish} data-testid='onboarding-skip'>
              {locales.onboarding_skip}
            </Button>
          )}
          {step > 0 && (
            <Button variant='outlined' onClick={(): void => setStep(step - 1)} data-testid='onboarding-back'>
              {locales.onboarding_back}
            </Button>
          )}
          {step < last ? (
            <Button variant='contained' onClick={(): void => setStep(step + 1)} data-testid='onboarding-next'>
              {locales.onboarding_next}
            </Button>
          ) : (
            <Button variant='contained' onClick={onFinish} data-testid='onboarding-finish'>
              {locales.onboarding_finish}
            </Button>
          )}
        </OnboardingFooterStyled>
      </OnboardingShellStyled>
    </Modal>
  );
}
