import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import Segmented from '@/components/base/Segmented/Segmented';
import DataTable from '@/components/common/DataTable/DataTable';
import { ELASTIC_SQL_PAGE, indentElasticJson } from '@/core/db/elasticConsole';
import type { ElasticConsoleResponse } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { Alert, Box, Button, Chip, IconButton, Tooltip, Typography } from '@mui/material';
import { type JSX, useMemo } from 'react';
import { toast } from 'sonner';
import type { DocTable } from '../documentResult';

/** Shown in the page; the whole answer can still be copied or exported. */
const MAX_SHOWN = 500_000;

type Props = {
  answers: ElasticConsoleResponse[];
  shown: number;
  table?: DocTable;
  view: 'table' | 'json';
  loading: boolean;
  onShow: (index: number) => void;
  onView: (view: 'table' | 'json') => void;
  onFix: () => void;
};

/** One answer at a time: the requests of the run as chips, then its rows as a grid or its JSON. */
export default function ElasticResult({
  answers,
  shown,
  table,
  view,
  loading,
  onShow,
  onView,
  onFix
}: Props): JSX.Element {
  const answer = answers[shown];
  const body = useMemo(() => {
    try {
      return indentElasticJson(answer.body);
    } catch {
      return answer.body; // plain text, or nothing (HEAD)
    }
  }, [answer.body]);
  const asTable = !!table && view === 'table';

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(body);
      toast.success(locales.copied);
    } catch {
      toast.error(locales.action_failed);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1,
          py: 0.5,
          borderBottom: 1,
          borderColor: 'divider',
          flexShrink: 0
        }}
      >
        <Box
          sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, flex: 1, minWidth: 0, maxHeight: 56, overflow: 'auto' }}
        >
          {answers.map((r, i) => (
            <Chip
              // The answers of one run never move, so their position is their identity.
              // eslint-disable-next-line @eslint-react/no-array-index-key
              key={i}
              label={`${r.method} ${r.path} · ${r.status}`}
              color={r.error ? 'error' : 'success'}
              variant={i === shown ? 'filled' : 'outlined'}
              onClick={(): void => onShow(i)}
            />
          ))}
        </Box>
        <Typography variant='caption' color='text.secondary' noWrap data-testid='elastic-result-info'>
          {table && `${locales.status_rows.replace('{n}', table.rows.length.toLocaleString())} · `}
          {answer.tookMs} ms
        </Typography>
        {table && (
          <Segmented
            value={view}
            onChange={onView}
            testId='elastic-view'
            ariaLabel={locales.es_result_view}
            options={[
              { value: 'table', label: locales.es_result_table },
              { value: 'json', label: 'JSON' }
            ]}
          />
        )}
        <Tooltip title={locales.es_copy_response}>
          <IconButton aria-label={locales.es_copy_response} onClick={(): void => void copy()}>
            <CustomIcon type='copy' size='s' />
          </IconButton>
        </Tooltip>
      </Box>
      {answer.error && (
        <Alert
          severity='error'
          action={
            <Button data-testid='elastic-fix-with-ai' onClick={onFix}>
              {locales.ai_fix_with_ai}
            </Button>
          }
        >
          {answer.error}
        </Alert>
      )}
      {table && table.rows.length === ELASTIC_SQL_PAGE && answer.path.includes('_sql') && (
        <Alert severity='info'>{locales.es_sql_first.replace('{n}', ELASTIC_SQL_PAGE.toLocaleString())}</Alert>
      )}
      <Box sx={{ flex: 1, minHeight: 0 }}>
        {asTable ? (
          <DataTable rows={table.rows} columns={table.columns} loading={loading} />
        ) : (
          <CodeEditor
            value={body.length > MAX_SHOWN ? `${body.slice(0, MAX_SHOWN)}\n…` : body}
            onChange={(): void => undefined}
            editable={false}
          />
        )}
      </Box>
    </Box>
  );
}
