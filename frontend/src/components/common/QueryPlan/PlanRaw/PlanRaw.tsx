import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import type { QueryPlan } from '@/types';
import { Box } from '@mui/material';
import type { JSX } from 'react';

const LANGUAGES = { json: 'json', xml: 'xml', text: 'plaintext' } as const;

/** One tag on each line; SQL Server sends the whole plan on one. */
const readable = ({ raw, rawFormat }: QueryPlan): string => (rawFormat === 'xml' ? raw.replace(/></g, '>\n<') : raw);

/** What the database answered. */
export default function PlanRaw({ plan }: { plan: QueryPlan }): JSX.Element {
  return (
    <Box data-testid='plan-raw' sx={{ flex: 1, minHeight: 0, height: '100%' }}>
      <CodeEditor
        value={readable(plan)}
        language={LANGUAGES[plan.rawFormat]}
        editable={false}
        onChange={(): void => undefined}
      />
    </Box>
  );
}
