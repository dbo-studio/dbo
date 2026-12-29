import { tools } from '@/core/utils';
import api from '@/api';
import Modal from '@/components/base/Modal/Modal';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { useSchemaDiagramQuery } from '@/core/diagram/useSchemaDiagramQuery';
import type { DiagramGraph } from '@/core/diagram/types';
import type { AutoCompleteType } from '@/types';
import locales from '@/locales';
import { Button, Stack, InputBase, Box, Typography, IconButton } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import {
  buckets,
  compileReport,
  methods,
  operators,
  outputNames,
  reportColumns,
  sourceSQL,
  type SqlEngine,
  type BuiltReport,
  type BuilderState,
  type Join,
  type Relation,
  type Measure,
  type Rule,
  type Bucket
} from './compileReport';

type Props = {
  connectionId: number;
  database?: string;
  schema?: string;
  engine: SqlEngine;
  meta: AutoCompleteType;
  onClose: () => void;
  onApply: (report: BuiltReport) => void;
};

const start = (source: Relation): BuilderState => ({
  source,
  fields: [],
  joins: [],
  groups: [],
  measures: [],
  filters: [],
  bucket: 'none',
  sort: '',
  descending: false,
  limit: '100'
});

type Link = { table: Relation; keys: Join['keys']; label: string };
function relationships(graph: DiagramGraph, name: string): Link[] {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const links: Link[] = [];
  for (const edge of graph.edges) {
    const from = nodes.get(edge.source);
    const to = nodes.get(edge.target);
    if (!from || !to || !edge.sourceColumns?.length || edge.sourceColumns.length !== edge.targetColumns?.length)
      continue;
    if (from.name !== name && to.name !== name) continue;
    const direct = from.name === name;
    const target = direct ? to : from;
    const left = direct ? edge.sourceColumns : edge.targetColumns;
    const right = direct ? edge.targetColumns : edge.sourceColumns;
    const keys = left.map((key, i) => ({ left: key, right: right[i] }));
    links.push({
      table: { ...target, columns: target.columns.map((column) => column.name) },
      keys,
      label: target.name + ' · ' + keys.map((pair) => pair.left + ' = ' + pair.right).join(', ')
    });
  }
  return links;
}

const option = (value: string) => ({ value, label: value });
const single = (picked: unknown): string => String((picked as SelectInputOption).value);
const many = (picked: unknown): string[] => (Array.isArray(picked) ? picked.map(single) : []);
const without = <T,>(list: T[], index: number): T[] => list.filter((_, i) => i !== index);
const replace = <T,>(list: T[], index: number, change: Partial<T>): T[] =>
  list.map((item, i) => (i === index ? { ...item, ...change } : item));

export default function VisualQuery({
  engine,
  connectionId,
  database,
  schema,
  meta,
  onClose,
  onApply
}: Props): JSX.Element {
  const [draft, setDraft] = useState(() => start({ name: '', schema, columns: [] }));
  const table = draft.source.name;
  const isView = meta.views.includes(table);
  const diagram = useSchemaDiagramQuery({
    connectionId,
    database: database ?? '',
    schema: schema ?? '',
    focusTables: [table],
    enabled: !!table && !isView
  });
  const baseNode = diagram.data?.nodes.find((node) => node.name === table);
  const known = baseNode?.columns?.map((item) => item.name) ?? meta.columns[table] ?? [];
  // Some drivers list views but only return column names for tables.
  const probe = useQuery({
    queryKey: ['report-source-columns', connectionId, database, schema, engine, draft.source],
    enabled: !!table && known.length === 0 && (isView || !diagram.isPending),
    queryFn: ({ signal }) =>
      api.question.previewQuestion(
        {
          connectionId,
          database,
          schema,
          sql: 'SELECT * FROM ' + sourceSQL(engine, draft.source) + ' WHERE 1 = 0',
          params: {}
        },
        signal
      ),
    retry: false
  });
  const source = {
    ...draft.source,
    columns: known.length ? known : (probe.data?.columns?.map((item) => item.name) ?? [])
  };
  const joins = diagram.data ? relationships(diagram.data, table) : [];
  const available = reportColumns(source, draft.joins);
  const choices = available.map((item) => ({ value: item.id, label: item.label }));
  const summarized = draft.groups.length > 0 || draft.measures.length > 0;
  const outputs = outputNames(draft, available);
  const built = source.columns.length ? compileReport(engine, { ...draft, source }) : undefined;
  const patch = (next: Partial<BuilderState>): void => setDraft({ ...draft, ...next });
  const updateJoins = (next: Join[]): void =>
    patch({ joins: next, filters: [], measures: [], fields: [], groups: [], bucket: 'none', sort: '' });
  const changeMetric = (index: number, next: Partial<Measure>): void =>
    patch({ measures: replace(draft.measures, index, next), sort: '' });
  const changeRule = (index: number, next: Partial<Rule>): void =>
    patch({ filters: replace(draft.filters, index, next) });
  const remove = (fn: () => void): JSX.Element => (
    <IconButton aria-label={locales.delete} onClick={fn}>
      ×
    </IconButton>
  );
  const preset = draft.groups.length ? draft.bucket : 'none';

  return (
    <Modal
      open
      title={locales.report_visual}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button
            variant='contained'
            data-testid='builder-apply'
            disabled={!built}
            onClick={() => built && onApply(built)}
          >
            {locales.report_visual_apply}
          </Button>
        </>
      }
    >
      <Stack spacing={2} data-testid='visual-query'>
        <Typography variant='caption' color='textSecondary'>
          {locales.report_visual_hint}
        </Typography>
        <SelectInput
          label={locales.report_visual_source}
          testId='builder-source'
          value={table}
          options={[...new Set([...meta.tables, ...meta.views])].sort().map(option)}
          onChange={(value) => setDraft(start({ name: single(value), schema, columns: [] }))}
        />
        {table &&
          (source.columns.length === 0 ? (
            <Typography color={probe.isError ? 'error' : 'textSecondary'}>
              {probe.isError ? locales.report_visual_no_columns : locales.loading}
            </Typography>
          ) : (
            <>
              {draft.joins.map((join, i) => (
                <Stack key={join.table.name} direction='row' spacing={1} sx={{ alignItems: 'center' }}>
                  <SelectInput
                    value={join.kind}
                    label={locales.report_visual_join_type}
                    options={['LEFT', 'INNER'].map(option)}
                    onChange={(value) =>
                      patch({ joins: replace(draft.joins, i, { kind: single(value) as Join['kind'] }) })
                    }
                  />
                  <Typography variant='body2'>
                    {join.table.name} · {join.keys.map((key) => key.left + ' = ' + key.right).join(', ')}
                  </Typography>
                  {remove(() => updateJoins(without(draft.joins, i)))}
                </Stack>
              ))}
              {joins.length > 0 ? (
                <SelectInput
                  testId='builder-join'
                  label={locales.report_visual_join}
                  options={joins
                    .filter((link) => !draft.joins.some((join) => join.table.name === link.table.name))
                    .map((link) => ({ label: link.label, value: link.label }))}
                  onChange={(value) => {
                    const picked = joins.find((link) => link.label === single(value));
                    if (picked) updateJoins([...draft.joins, { ...picked, kind: 'LEFT' }]);
                  }}
                />
              ) : (
                !isView && (
                  <Typography variant='caption'>
                    {diagram.isPending ? locales.loading : locales.report_visual_no_keys}
                  </Typography>
                )
              )}
              {!summarized && (
                <SelectInput
                  isMulti
                  testId='builder-fields'
                  label={locales.columns}
                  emptylabel={locales.report_visual_columns}
                  options={choices}
                  value={draft.fields}
                  onChange={(value) => patch({ fields: many(value), sort: '' })}
                />
              )}
              {draft.filters.map((rule, index) => (
                <Stack
                  key={rule.key}
                  direction='row'
                  spacing={1}
                  sx={{ alignItems: 'center' }}
                  data-testid='builder-filter'
                >
                  <SelectInput
                    label={locales.report_visual_field}
                    testId='builder-filter-field'
                    value={rule.column}
                    options={choices}
                    onChange={(value) => changeRule(index, { column: single(value) })}
                  />
                  <SelectInput
                    label={locales.report_visual_op}
                    testId='builder-operator'
                    value={rule.op}
                    options={operators.map(option)}
                    onChange={(value) => changeRule(index, { op: single(value) as Rule['op'] })}
                  />
                  {!rule.op.endsWith('NULL') && (
                    <InputBase
                      value={rule.value}
                      placeholder={locales.report_visual_value}
                      inputProps={{ 'data-testid': 'builder-value', 'aria-label': locales.report_visual_value }}
                      onChange={(event) => changeRule(index, { value: event.target.value })}
                    />
                  )}
                  {remove(() => patch({ filters: without(draft.filters, index) }))}
                </Stack>
              ))}
              <Button
                data-testid='builder-add-rule'
                disabled={!choices.length}
                onClick={() =>
                  patch({
                    filters: [...draft.filters, { key: tools.uuid(), column: choices[0].value, op: '=', value: '' }]
                  })
                }
              >
                {locales.report_visual_filter}
              </Button>
              <SelectInput
                isMulti
                testId='builder-groups'
                label={locales.report_visual_group}
                value={draft.groups}
                options={choices}
                onChange={(value) => patch({ groups: many(value), sort: '', bucket: 'none' })}
              />
              {draft.groups.length > 0 && (
                <SelectInput
                  label={locales.report_visual_bucket}
                  testId='builder-bucket'
                  value={preset}
                  options={buckets.map((key) => ({
                    label: key === 'none' ? locales.report_visual_none : key,
                    value: key
                  }))}
                  onChange={(value) => patch({ bucket: single(value) as Bucket })}
                />
              )}
              {draft.measures.map((measure, index) => (
                <Stack key={measure.key} direction='row' spacing={1} sx={{ alignItems: 'center' }}>
                  <SelectInput
                    label={locales.report_visual_rollup}
                    testId='builder-aggregate'
                    value={measure.fn}
                    options={methods.map(option)}
                    onChange={(value) =>
                      changeMetric(index, {
                        fn: single(value) as Measure['fn'],
                        column: measure.column === '*' && single(value) !== 'COUNT' ? '' : measure.column
                      })
                    }
                  />
                  <SelectInput
                    label={locales.report_visual_field}
                    testId='builder-measure'
                    value={measure.column}
                    options={[
                      ...(measure.fn === 'COUNT' ? [{ value: '*', label: locales.report_visual_all }] : []),
                      ...choices
                    ]}
                    onChange={(value) => changeMetric(index, { column: single(value) })}
                  />
                  {remove(() => patch({ measures: without(draft.measures, index), sort: '' }))}
                </Stack>
              ))}
              <Button
                data-testid='builder-add-measure'
                onClick={() =>
                  patch({ measures: [...draft.measures, { key: tools.uuid(), fn: 'COUNT', column: '*' }], sort: '' })
                }
              >
                {locales.report_visual_measure}
              </Button>
              <Stack direction='row' spacing={1} sx={{ alignItems: 'center' }}>
                <SelectInput
                  label={locales.report_visual_sort}
                  value={draft.sort || 'default'}
                  testId='builder-sort'
                  options={[{ value: 'default', label: locales.report_visual_original }, ...outputs.map(option)]}
                  onChange={(value) => patch({ sort: single(value) === 'default' ? '' : single(value) })}
                />
                <Button
                  disabled={!draft.sort}
                  data-testid='builder-direction'
                  onClick={() => patch({ descending: !draft.descending })}
                >
                  {draft.descending ? locales.report_visual_group_desc : locales.report_visual_group_asc}
                </Button>
                <InputBase
                  type='number'
                  value={draft.limit}
                  onChange={(event) => patch({ limit: event.target.value })}
                  inputProps={{ min: 1, max: 10000, 'aria-label': locales.limit, 'data-testid': 'builder-limit' }}
                />
              </Stack>
              <Typography variant='caption'>{locales.report_visual_result}</Typography>
              <Box
                component='pre'
                data-testid='builder-sql'
                sx={{
                  m: 0,
                  p: 1,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  bgcolor: 'action.hover',
                  overflowWrap: 'anywhere'
                }}
              >
                {built?.sql ?? locales.report_visual_help}
              </Box>
            </>
          ))}
      </Stack>
    </Modal>
  );
}
