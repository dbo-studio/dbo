import ResizableYBox from '@/components/base/ResizableBox/ResizableYBox';
import { ToolbarStyled } from '@/components/base/Toolbar/Toolbar.styled';
import ResultGrid from '../ResultGrid/ResultGrid';
import { variables } from '@/core/theme/variables';
import { useCan } from '@/hooks/useFeaturePermissions';
import { PERM } from '@/core/auth/permissions';
import Segmented from '@/components/base/Segmented/Segmented';
import api from '@/api';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import SqlEditor from '@/components/base/SqlEditor/SqlEditor';
import VisualQuery from './VisualQuery';
import type { BuiltReport } from './compileReport';
import { connectionDriver, isNoSQLType } from '@/core/db/connectionAliases';
import { useCurrentConnection } from '@/hooks/useCurrentConnection';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import ChartView from '@/components/common/ChartView/ChartView';
import type { ChartReport } from '@/components/common/AiChatPanel/utils/chartReport';
import { useSaveReport } from '@/components/common/AiChatPanel/hooks/useSaveReport';
import PinReportButton from '../PinReportButton/PinReportButton';
import ParamInput from '../ParamInput/ParamInput';
import { autoChart, CHART_TYPES, numericColumns, questionParams } from '@/core/charts/chartSpec';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { Box, Button, CircularProgress, FormControlLabel, InputBase, Stack, Switch, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type JSX } from 'react';

const HEIGHT_KEY = 'report-sql-height';
const EMPTY_AUTOCOMPLETE = { databases: [], views: [], schemas: [], tables: [], columns: {} };

/** The canvas's Report tab: the agent's chart large, with its SQL, type and axes editable, like a Metabase question. */
export default function ReportEditor({
  report,
  onCreated,
  scope
}: {
  report: ChartReport;
  onCreated?: (saved: ChartReport) => void;
  /** Database and schema to run in. The workstation omits it and follows the chat's context. */
  scope?: { database?: string; schema?: string };
}): JSX.Element {
  const can = useCan();
  const connectionId = useConnectionStore((state) => state.currentConnectionId);
  // A MongoDB or Redis report is a JSON pipeline or command: no SQL editor. Its {{filters}} still take values.
  const engine = useCurrentConnection()?.type;
  const dialect = connectionDriver(engine);
  const noSql = isNoSQLType(engine);
  const [building, setBuilding] = useState(false);

  const [edited, setEdited] = useState<ChartReport>(report);
  const [height, setHeight] = useState(() =>
    Math.min(480, Math.max(50, Number(localStorage.getItem(HEIGHT_KEY)) || 160))
  );
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [elapsed, setElapsed] = useState<number>();
  const [sql, setSql] = useState(report.sql);
  // Values for the {{filters}}; saving keeps them as the report's defaults.
  const [params, setParams] = useState<Record<string, string>>(report.params ?? {});
  // A newer chart from the agent replaces what was being edited.
  const [shownId, setShownId] = useState(report.id);
  if (shownId !== report.id) {
    setElapsed(undefined);
    setBuilding(false);
    setShownId(report.id);
    setEdited(report);
    setSql(report.sql);
    setParams(report.params ?? {});
  }

  const chatContext = useAiStore((state) => state.context);
  const { database, schema } = scope ?? chatContext;
  // The chat already loads this for its @ menu; the editor shares the cached copy.
  const { data: autocomplete } = useQuery({
    queryKey: ['ai_autocomplete', connectionId, database, schema],
    queryFn: () => api.query.autoComplete({ connectionId: Number(connectionId), database, schema }),
    enabled: !!connectionId
  });

  const { mutate: save, isPending: saving } = useSaveReport(scope);
  const handleSaved = (saved: ChartReport): void => {
    setEdited(saved);
    if (!report.questionId) onCreated?.(saved);
  };
  const runControllerRef = useRef<AbortController | null>(null);
  const {
    mutate: run,
    isPending,
    error
  } = useMutation({
    mutationFn: async (built?: BuiltReport) => {
      const query = built ?? { sql, params };
      const { database, schema } = scope ?? useAiStore.getState().context;
      runControllerRef.current = new AbortController();
      const start = performance.now();
      const result = await api.question.previewQuestion(
        { connectionId: Number(connectionId), ...query, database, schema },
        runControllerRef.current.signal
      );
      return { result, built, query, duration: Math.round(performance.now() - start), id: report.id };
    },
    onSuccess: ({ result, duration, id, built, query }) => {
      if (id !== report.id) return;
      setElapsed(duration);
      const columns = result.columns?.map((column) => column.name) ?? Object.keys(result.rows[0] ?? {});
      setEdited((current) => ({
        ...current,
        sql: query.sql,
        rows: result.rows,
        columns,
        spec: built ? autoChart(result.rows, columns) : current.spec
      }));
    }
  });

  const multi = ['bar', 'line', 'area', 'row'].includes(edited.spec.type);
  const measures = numericColumns(edited.rows, edited.columns);
  const option = (value: string): SelectInputOption => ({ value, label: value });

  const patchSpec = (next: Partial<typeof edited.spec>): void =>
    setEdited({ ...edited, spec: { ...edited.spec, ...next } });
  const picked = (value: unknown): string => (value as SelectInputOption).value as string;
  // The chart types with more than an x and one measure ask for the rest here.
  const extras = (
    <Stack direction='row' spacing={1} sx={{ flexWrap: 'wrap' }}>
      {(edited.spec.type === 'heatmap' || edited.spec.type === 'pivot') && (
        <Box sx={{ flex: 1, minWidth: 140 }}>
          <SelectInput
            label={locales.ai_report_group}
            testId='ai-report-group'
            value={edited.spec.group}
            options={edited.columns.map(option)}
            onChange={(value) => patchSpec({ group: picked(value) })}
          />
        </Box>
      )}
      {edited.spec.type === 'combo' && (
        <Box sx={{ flex: 1, minWidth: 140 }}>
          <SelectInput
            label={locales.ai_report_line}
            testId='ai-report-line'
            value={edited.spec.y[1]}
            options={measures.filter((measure) => measure !== edited.spec.y[0]).map(option)}
            onChange={(value) => patchSpec({ y: [edited.spec.y[0], picked(value)] })}
          />
        </Box>
      )}
      {edited.spec.type === 'scatter' && (
        <Box sx={{ flex: 1, minWidth: 140 }}>
          <SelectInput
            label={locales.ai_report_size}
            testId='ai-report-size'
            value={edited.spec.size}
            options={measures.map(option)}
            onChange={(value) => patchSpec({ size: picked(value) })}
          />
        </Box>
      )}
      {edited.spec.type === 'gauge' && (
        <FieldInput
          type='number'
          placeholder={locales.ai_report_goal}
          value={edited.spec.goal ?? ''}
          onChange={(event) => patchSpec({ goal: Number(event.target.value) || undefined })}
          inputProps={{ 'aria-label': locales.ai_report_goal, 'data-testid': 'ai-report-goal' }}
          mb={0}
        />
      )}
    </Stack>
  );

  return (
    <Stack spacing={1.5} sx={{ containerType: 'inline-size' }} data-testid='ai-report-editor'>
      <ToolbarStyled>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {/* InputBase, not FieldInput: that adds an empty label row whose margin pushes the field off the buttons. */}
          <InputBase
            fullWidth
            value={edited.title}
            onChange={(event) => setEdited({ ...edited, title: event.target.value })}
            inputProps={{ 'aria-label': locales.ai_report_name, 'data-testid': 'ai-report-title' }}
          />
        </Box>
        <Stack direction='row' spacing={1} sx={{ alignItems: 'center', flexShrink: 0 }}>
          {!!dialect && !noSql && (
            <Button data-testid='report-build' disabled={isPending} onClick={() => setBuilding(true)}>
              {locales.report_visual}
            </Button>
          )}
          <Button
            variant='contained'
            disabled={isPending || !sql.trim()}
            onClick={() => run()}
            startIcon={
              isPending ? <CircularProgress aria-label={locales.loading} size={12} color='inherit' /> : undefined
            }
            data-testid='ai-report-run'
          >
            {locales.ai_report_run}
          </Button>
          {isPending && (
            <Button onClick={() => runControllerRef.current?.abort()} data-testid='ai-report-cancel'>
              {locales.cancel}
            </Button>
          )}
          {!report.readOnly && can(PERM.boardsReports) && (
            <Button
              variant='outlined'
              disabled={saving || !edited.title.trim() || !sql.trim()}
              onClick={() => save({ ...edited, sql, params }, { onSuccess: handleSaved })}
              data-testid='ai-report-save-canvas'
            >
              {locales.ai_report_save}
            </Button>
          )}
          {!report.shared && can(PERM.boardsReports) && can(PERM.boardsDashboards) && (
            <PinReportButton scope={scope} report={{ ...edited, sql, params }} onSaved={handleSaved} />
          )}
        </Stack>
      </ToolbarStyled>
      {building &&
        !!connectionId &&
        dialect &&
        dialect !== 'redis' &&
        dialect !== 'mongodb' &&
        dialect !== 'elasticsearch' && (
          <VisualQuery
            engine={dialect}
            connectionId={Number(connectionId)}
            database={database}
            schema={schema}
            meta={autocomplete ?? EMPTY_AUTOCOMPLETE}
            onClose={() => setBuilding(false)}
            onApply={(built) => {
              setSql(built.sql);
              setParams(built.params);
              setEdited((current) => ({ ...current, sql: built.sql, params: built.params, rows: [], columns: [] }));
              setElapsed(undefined);
              setView('chart');
              setBuilding(false);
              run(built);
            }}
          />
        )}
      <ResizableYBox
        direction='ttb'
        height={height}
        maxHeight={480}
        onChange={(next) => {
          setHeight(next);
          localStorage.setItem(HEIGHT_KEY, String(next));
        }}
      >
        <Box
          data-testid='ai-report-sql'
          sx={{
            display: 'flex',
            height: '100%',
            border: 1,
            borderColor: 'divider',
            borderRadius: variables.radius.small,
            overflow: 'hidden'
          }}
        >
          {noSql ? (
            <CodeEditor value={sql} onChange={setSql} language='json' />
          ) : (
            <SqlEditor
              value={sql}
              onChange={setSql}
              autocomplete={autocomplete ?? EMPTY_AUTOCOMPLETE}
              onRunQuery={() => run()}
            />
          )}
        </Box>
      </ResizableYBox>
      {error && (
        <Typography variant='caption' color='error'>
          {error.message}
        </Typography>
      )}
      {questionParams(sql).length > 0 && (
        <Stack direction='row' spacing={1} sx={{ flexWrap: 'wrap' }} data-testid='ai-report-params'>
          {questionParams(sql).map((param) => (
            <ParamInput
              key={param.name}
              param={param}
              value={params[param.name] ?? ''}
              onChange={(value) => setParams((current) => ({ ...current, [param.name]: value }))}
              onCommit={() => undefined}
              connectionId={Number(connectionId)}
              scope={{ database, schema }}
            />
          ))}
        </Stack>
      )}
      <Stack direction='row' spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Segmented
          testId='report-view'
          value={view}
          onChange={setView}
          options={[
            { value: 'chart', label: locales.ai_chart },
            { value: 'table', label: locales.ai_unit_table }
          ]}
        />
        <Typography variant='caption' data-testid='report-status'>
          {edited.rows.length} {locales.ai_unit_rows}
          {elapsed !== undefined && ` · ${elapsed} ms`}
        </Typography>
      </Stack>
      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: 'minmax(0,1fr) 220px',
          '@container (max-width: 680px)': { gridTemplateColumns: 'minmax(0,1fr)' }
        }}
      >
        <Box sx={{ height: 320, minWidth: 0 }}>
          {view === 'chart' ? (
            <ChartView rows={edited.rows} columns={edited.columns} spec={edited.spec} height={320} />
          ) : (
            <ResultGrid result={edited} showQuery={false} />
          )}
        </Box>
        <Stack spacing={1}>
          <SelectInput
            testId='ai-report-type'
            label={locales.ai_chart}
            value={edited.spec.type}
            onChange={(value) => patchSpec({ type: picked(value) as typeof edited.spec.type })}
            options={CHART_TYPES.map((type) => ({ value: type, label: locales[`ai_chart_type_${type}`] }))}
          />
          {['bar', 'row', 'area'].includes(edited.spec.type) && (
            <FormControlLabel
              label={locales.ai_report_stacked}
              control={
                <Switch
                  size='small'
                  checked={!!edited.spec.stacked}
                  onChange={(event) =>
                    setEdited({ ...edited, spec: { ...edited.spec, stacked: event.target.checked } })
                  }
                  slotProps={{
                    input: { 'data-testid': 'ai-report-stacked' } as React.InputHTMLAttributes<HTMLInputElement>
                  }}
                />
              }
            />
          )}
          <Stack spacing={1}>
            <Box sx={{ flex: 1 }}>
              <SelectInput
                label={locales.ai_report_x}
                testId='ai-report-x'
                value={edited.spec.x}
                options={edited.columns.map(option)}
                onChange={(value) =>
                  setEdited({ ...edited, spec: { ...edited.spec, x: (value as SelectInputOption).value as string } })
                }
              />
            </Box>
            <Box sx={{ flex: 1 }}>
              <SelectInput
                label={locales.ai_report_y}
                testId='ai-report-y'
                isMulti={multi}
                value={multi ? edited.spec.y : edited.spec.y[0]}
                options={measures.map(option)}
                onChange={(value) => {
                  const y = Array.isArray(value) ? value.map(picked) : [picked(value)];
                  if (y.length) patchSpec({ y });
                }}
              />
            </Box>
          </Stack>
          {extras}
          {edited.spec.type !== 'table' && (
            <>
              <SelectInput
                testId='report-sort'
                label={locales.sorts}
                value={edited.spec.sort ?? 'none'}
                options={[
                  { value: 'none', label: locales.ai_report_order },
                  { value: 'x', label: locales.ai_report_x },
                  { value: 'y-asc', label: locales.sort_asc },
                  { value: 'y-desc', label: locales.sort_desc }
                ]}
                onChange={(value) => patchSpec({ sort: picked(value) as typeof edited.spec.sort })}
              />
              <FieldInput
                label={locales.limit}
                type='number'
                value={edited.spec.limit ?? ''}
                inputProps={{ min: 1, 'data-testid': 'report-limit' }}
                onChange={(event) =>
                  patchSpec({ limit: Math.max(0, Math.floor(Number(event.target.value))) || undefined })
                }
                mb={0}
              />
              <SelectInput
                testId='report-format'
                label={locales.format}
                value={edited.spec.format ?? 'number'}
                options={[
                  { value: 'number', label: locales.ai_chart_type_number },
                  { value: 'percent', label: locales.ai_report_percent },
                  { value: 'currency', label: locales.ai_report_currency }
                ]}
                onChange={(value) => patchSpec({ format: picked(value) as typeof edited.spec.format })}
              />
              {edited.spec.format === 'currency' && (
                <FieldInput
                  label={locales.ai_report_currency}
                  placeholder='USD'
                  value={edited.spec.currency ?? ''}
                  inputProps={{ maxLength: 3 }}
                  onChange={(event) => patchSpec({ currency: event.target.value.toUpperCase() })}
                  mb={0}
                />
              )}
              <FieldInput
                type='number'
                label={locales.ai_report_decimals}
                value={edited.spec.decimals ?? ''}
                inputProps={{ min: 0, max: 12 }}
                onChange={(event) =>
                  patchSpec({
                    decimals:
                      event.target.value === ''
                        ? undefined
                        : Math.min(12, Math.max(0, Math.floor(Number(event.target.value))))
                  })
                }
                mb={0}
              />
              <FieldInput
                label={locales.ai_report_x_label}
                value={edited.spec.xLabel ?? ''}
                onChange={(event) => patchSpec({ xLabel: event.target.value })}
                mb={0}
              />
              <FieldInput
                label={locales.ai_report_y_label}
                value={edited.spec.yLabel ?? ''}
                onChange={(event) => patchSpec({ yLabel: event.target.value })}
                mb={0}
              />
            </>
          )}
        </Stack>
      </Box>
    </Stack>
  );
}
