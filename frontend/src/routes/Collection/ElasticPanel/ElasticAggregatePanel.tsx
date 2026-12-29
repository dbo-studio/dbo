import api from '@/api';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import ChartView from '@/components/common/ChartView/ChartView';
import type { ChartSpec } from '@/core/charts/chartSpec';
import {
  aggregationBody,
  aggregationRows,
  ELASTIC_INTERVALS,
  ELASTIC_METRICS,
  type ElasticAggregation,
  type ElasticAggregationResult,
  type ElasticInterval,
  type ElasticMetric
} from '@/core/db/elasticAggregation';
import { elasticQueryOf, exactField } from '@/core/db/elasticQuery';
import { elasticErrorText, elasticIndexPath, elasticRequest } from '@/core/db/elasticRequest';
import { useCanReports } from '@/hooks/useFeaturePermissions';
import locales from '@/locales';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import { ServerFormStyled } from '@/components/common/ServerPanel/ServerPanel.styled';
import { pickServerOption } from '@/components/common/ServerPanel/serverPanelShared';
import { useTabStore } from '@/store/tabStore/tab.store';
import { Box, Button } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { toast } from 'sonner';
import type { ElasticPanelProps } from './elasticPanelTypes';

const NUMBERS = new Set([
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'half_float',
  'scaled_float',
  'unsigned_long'
]);
const DATES = new Set(['date', 'date_nanos']);

const option = (value: string, label = value): { value: string; label: string } => ({ value, label });

/** One grouping and one number, drawn as a chart. The same search can be kept as a report for a dashboard. */
export default function ElasticAggregatePanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const canReports = useCanReports();
  const addQuestionTab = useTabStore((s) => s.addQuestionTab);
  const { data: spec } = useQuery({
    queryKey: ['nosql', 'describe', connectionId, containerId],
    queryFn: () => api.nosql.describe(connectionId, containerId)
  });
  const [form, setForm] = useState<ElasticAggregation>({
    group: 'terms',
    field: '',
    interval: 'day',
    size: 10,
    metric: 'count',
    metricField: ''
  });
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ rows: Record<string, unknown>[]; spec: ChartSpec } | null>(null);

  const fields = spec?.fields ?? [];
  const patch = (next: Partial<ElasticAggregation>): void => setForm((f) => ({ ...f, ...next }));
  const groupFields = fields.filter((f) =>
    form.group === 'date_histogram'
      ? f.types.some((t) => DATES.has(t))
      : // A text field cannot be grouped by; its keyword subfield is in the list on its own.
        exactField(f.name, fields) === f.name && !f.types.some((t) => t === 'object' || t === 'nested')
  );
  const metricFields =
    form.metric === 'cardinality'
      ? fields.filter((f) => exactField(f.name, fields) === f.name)
      : fields.filter((f) => f.types.some((t) => NUMBERS.has(t)));
  const ready = (form.group === 'none' || form.field) && (form.metric === 'count' || form.metricField);

  const body = (): Record<string, unknown> => aggregationBody(form, elasticQueryOf(filter));
  const path = `/${elasticIndexPath(containerId)}/_search`;

  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await elasticRequest<ElasticAggregationResult>(connectionId, 'POST', path, body());
      if (!res) return;
      const y = form.group === 'none' || form.metric !== 'count' ? 'value' : 'count';
      setResult({
        rows: aggregationRows(form, res),
        spec:
          form.group === 'none'
            ? { type: 'number', y: [y] }
            : { type: form.group === 'terms' ? 'bar' : 'line', x: 'group', y: [y] }
      });
    } catch (error) {
      const text = error instanceof SyntaxError ? locales.es_invalid_json : elasticErrorText(error);
      toast.error(text ?? locales.action_failed);
    } finally {
      setBusy(false);
    }
  };

  const report = (): void => {
    try {
      addQuestionTab({
        name: `${containerId}: ${form.field || form.metric}`,
        draft: { sql: JSON.stringify({ command: `POST ${path}\n${JSON.stringify(body())}` }), preview: true }
      });
    } catch {
      toast.error(locales.es_invalid_json);
    }
  };

  const columns = Object.keys(result?.rows[0] ?? {});

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-aggregate'>
      <ServerFormStyled>
        <SelectInput
          label={locales.es_group_by}
          testId='es-agg-group'
          value={form.group}
          options={[
            option('terms', locales.es_group_terms),
            option('date_histogram', locales.es_group_date),
            option('none', locales.es_group_none)
          ]}
          onChange={(o): void => patch({ group: pickServerOption(o) as ElasticAggregation['group'], field: '' })}
        />
        {form.group !== 'none' && (
          <SelectInput
            label={locales.es_field}
            testId='es-agg-field'
            value={form.field}
            options={groupFields.map((f) => option(f.name))}
            onChange={(o): void => patch({ field: pickServerOption(o) })}
          />
        )}
        {form.group === 'date_histogram' && (
          <SelectInput
            label={locales.es_interval}
            testId='es-agg-interval'
            value={form.interval}
            options={ELASTIC_INTERVALS.map((i) => option(i))}
            onChange={(o): void => patch({ interval: pickServerOption(o) as ElasticInterval })}
          />
        )}
        {form.group === 'terms' && (
          <FieldInput
            margin='none'
            type='number'
            label={locales.es_top}
            value={form.size}
            onChange={(e): void => patch({ size: Math.min(1000, Math.max(1, Number(e.target.value) || 1)) })}
            inputProps={{ 'aria-label': 'es-agg-size', min: 1, max: 1000 }}
          />
        )}
        <SelectInput
          label={locales.es_measure}
          testId='es-agg-metric'
          value={form.metric}
          options={ELASTIC_METRICS.map((m) => option(m, m === 'cardinality' ? locales.es_distinct : m))}
          onChange={(o): void => patch({ metric: pickServerOption(o) as ElasticMetric, metricField: '' })}
        />
        {form.metric !== 'count' && (
          <SelectInput
            label={locales.es_measure_field}
            testId='es-agg-metric-field'
            value={form.metricField}
            options={metricFields.map((f) => option(f.name))}
            onChange={(o): void => patch({ metricField: pickServerOption(o) })}
          />
        )}
        <FieldInput
          margin='none'
          label={locales.es_only_matching}
          placeholder='status:active'
          value={filter}
          onChange={(e): void => setFilter(e.target.value)}
          inputProps={{ 'aria-label': 'es-agg-filter' }}
        />
        <Button variant='contained' disabled={!ready || busy} data-testid='es-agg-run' onClick={(): void => void run()}>
          {locales.nosql_run}
        </Button>
        {canReports && (
          <Button disabled={!ready} data-testid='es-agg-report' onClick={report}>
            {locales.es_open_as_report}
          </Button>
        )}
      </ServerFormStyled>
      {result && (
        <>
          <ChartView rows={result.rows} columns={columns} spec={result.spec} height={300} />
          <ServerGrid headers={columns} values={result.rows.map((r) => columns.map((c) => r[c]))} />
        </>
      )}
    </Box>
  );
}
