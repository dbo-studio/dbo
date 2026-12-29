import { elasticErrorText } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { Alert } from '@mui/material';
import type { JSX } from 'react';

/** Why a page is empty, in the cluster's own words. A 403 names the privilege the account is missing. */
export default function ElasticFailure({ error }: { error: unknown }): JSX.Element {
  return (
    <Alert severity='error' data-testid='elastic-error'>
      {elasticErrorText(error) ?? locales.action_failed}
    </Alert>
  );
}
