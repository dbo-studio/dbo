import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import { CONNECTION_ALIASES } from '@/core/db/connectionAliases';
import { Tooltip } from '@mui/material';
import type { JSX } from 'react';
import { EngineListStyled } from './Onboarding.styled';

// One entry per brand: "Amazon RDS (MySQL)" and "Amazon RDS (PostgreSQL)" share a logo and a name.
const ENGINES = Array.from(
  new Map(CONNECTION_ALIASES.map(({ logo, name }) => [logo, name.replace(/ \(.*\)$/, '')])).entries()
);

/** The databases DBO opens; the name shows on hover. */
export default function WelcomeStep(): JSX.Element {
  return (
    <EngineListStyled data-testid='onboarding-welcome'>
      {ENGINES.map(([logo, name]) => (
        <Tooltip key={logo} title={name}>
          <span>
            <CustomIcon type={logo as keyof typeof IconTypes} size='l' />
          </span>
        </Tooltip>
      ))}
    </EngineListStyled>
  );
}
