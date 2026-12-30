import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import { openExternal } from '@/core/help/openExternal';
import locales from '@/locales';
import { Box, Button, IconButton, Link, Tooltip, Typography } from '@mui/material';
import type { JSX } from 'react';
import type { PlanTip } from '../../helpers/planTips';
import { PlanTipStyled } from '../PlanSide.styled';

type PlanTipCardProps = {
  tip: PlanTip;
  onSelect: (step: number) => void;
  onDismiss: (id: string) => void;
  onOpenSql?: (sql: string) => void;
};

export default function PlanTipCard({ tip, onSelect, onDismiss, onOpenSql }: PlanTipCardProps): JSX.Element {
  const { id, step, title, text, sql, learnMore } = tip;

  return (
    <PlanTipStyled data-testid='plan-tip'>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
        {step === undefined ? (
          <Typography variant='subtitle2' sx={{ flex: 1 }}>
            {title}
          </Typography>
        ) : (
          <Link
            component='button'
            variant='subtitle2'
            underline='hover'
            color='textPrimary'
            sx={{ flex: 1, textAlign: 'left' }}
            onClick={(): void => onSelect(step)}
          >
            {title}
          </Link>
        )}
        <Tooltip title={locales.plan_dismiss}>
          <IconButton aria-label={locales.plan_dismiss} onClick={(): void => onDismiss(id)}>
            <CustomIcon type='close' size='xs' />
          </IconButton>
        </Tooltip>
      </Box>
      <Typography variant='caption' color='textSubdued'>
        {text}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {sql && onOpenSql && (
          <Tooltip describeChild title={sql}>
            <Button variant='outlined' onClick={(): void => onOpenSql(sql)}>
              {locales.plan_open_sql}
            </Button>
          </Tooltip>
        )}
        {learnMore && <Button onClick={(): void => void openExternal(learnMore)}>{locales.plan_learn_more}</Button>}
      </Box>
    </PlanTipStyled>
  );
}
