import api from '@/api';
import type { AiUsageBreakdownItem, AiUsageDailyPoint } from '@/api/ai/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import InfoTooltip from '@/components/base/InfoTooltip/InfoTooltip';
import { isLocalAgent, PROVIDER_NAMES } from '@/core/ai/providerNames';
import { effortLabel } from '@/core/ai/reasoningEffort';
import { variables } from '@/core/theme/variables';
import locales from '@/locales';
import type { AiProviderType } from '@/types';
import { alpha, Box, Button, Chip, IconButton, Skeleton, Tooltip, Typography, useTheme } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import ProviderLogo from '../AiProvidersPanel/ProviderLogo';
import {
  UsageBarFillStyled,
  UsageBarTrackStyled,
  UsageCardStyled,
  UsageEffortGridStyled,
  UsageEffortTileStyled,
  UsageHeaderStyled,
  UsageKpiGridStyled,
  UsageKpiValueStyled,
  UsageRecentRowStyled,
  UsageRootStyled,
  UsageSegmentButtonStyled,
  UsageSegmentGroupStyled,
  UsageTwoColStyled
} from './AiUsagePanel.styled';
import {
  formatCompactTokens,
  formatDayLabel,
  formatDuration,
  formatExactTokens,
  formatFullDate,
  formatRelativeTime,
  formatUsd
} from './formatUsage';

type RangeDays = 7 | 30 | 90;
type ChartMetric = 'tokens' | 'requests';

const RANGES: ReadonlyArray<{ days: RangeDays; label: string }> = [
  { days: 7, label: locales.ai_usage_range_7d },
  { days: 30, label: locales.ai_usage_range_30d },
  { days: 90, label: locales.ai_usage_range_90d }
];

const KNOWN_PROVIDER_TYPES = new Set<string>(Object.keys(PROVIDER_NAMES));

function asProviderType(value: string | undefined): AiProviderType['type'] | undefined {
  return value && KNOWN_PROVIDER_TYPES.has(value) ? (value as AiProviderType['type']) : undefined;
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'completion':
      return locales.ai_usage_kind_completion;
    case 'summary':
      return locales.ai_usage_kind_summary;
    default:
      return locales.ai_usage_kind_chat;
  }
}

export default function AiUsagePanel(): JSX.Element {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const [days, setDays] = useState<RangeDays>(7);
  const [metric, setMetric] = useState<ChartMetric>('tokens');
  const [confirmClear, setConfirmClear] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['ai-usage', days],
    queryFn: () => api.ai.getUsage(days),
    staleTime: 15_000
  });

  const { mutate: clearHistory, isPending: clearing } = useMutation({
    mutationFn: () => api.ai.clearUsage(),
    onSuccess: () => {
      setConfirmClear(false);
      toast.success(locales.ai_usage_cleared);
      void queryClient.invalidateQueries({ queryKey: ['ai-usage'] });
    }
  });

  const seriesColors = {
    input: theme.palette.primary.main,
    output: theme.palette.success.main,
    cached: theme.palette.info.main,
    reasoning: theme.palette.warning.main
  };

  const axisTick = { fontSize: variables.fontSize.xs, fill: theme.palette.text.secondary };
  const summary = data?.summary;
  const hasUsage = (summary?.requests ?? 0) > 0;
  const maxEffortAvg = Math.max(1, ...(data?.byEffort.map((e) => e.avgTokensPerRequest) ?? [1]));

  return (
    <UsageRootStyled data-testid='ai-usage-panel'>
      <UsageHeaderStyled>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Typography variant='subtitle2'>{locales.ai_usage_heading}</Typography>
          <InfoTooltip title={locales.ai_usage_help} />
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <UsageSegmentGroupStyled role='group' aria-label='Usage range'>
            {RANGES.map((item) => (
              <UsageSegmentButtonStyled
                key={item.days}
                active={days === item.days}
                onClick={() => setDays(item.days)}
                data-testid={`ai-usage-range-${item.days}`}
              >
                {item.label}
              </UsageSegmentButtonStyled>
            ))}
          </UsageSegmentGroupStyled>

          <Tooltip title={locales.refresh}>
            <IconButton onClick={() => void refetch()} disabled={isFetching} data-testid='ai-usage-refresh'>
              <CustomIcon type='refresh' size='xs' />
            </IconButton>
          </Tooltip>

          {hasUsage ? (
            confirmClear ? (
              <Button
                color='error'
                variant='contained'
                loading={clearing}
                onClick={() => clearHistory()}
                onBlur={() => setConfirmClear(false)}
                data-testid='ai-usage-clear-confirm'
              >
                {locales.ai_usage_clear_confirm}
              </Button>
            ) : (
              <Button
                color='inherit'
                variant='outlined'
                onClick={() => setConfirmClear(true)}
                data-testid='ai-usage-clear'
                sx={{ color: 'text.secondary', borderColor: 'divider' }}
              >
                {locales.ai_usage_clear}
              </Button>
            )
          ) : null}
        </Box>
      </UsageHeaderStyled>

      {isLoading ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <UsageKpiGridStyled>
            {[0, 1, 2, 3].map((idx) => (
              <Skeleton key={idx} variant='rounded' height={92} />
            ))}
          </UsageKpiGridStyled>
          <Skeleton variant='rounded' height={220} />
        </Box>
      ) : !hasUsage || !data || !summary ? (
        <UsageCardStyled sx={{ alignItems: 'center', textAlign: 'center', py: 5, gap: 1 }} data-testid='ai-usage-empty'>
          <Box
            sx={{
              width: 40,
              height: 40,
              borderRadius: '50%',
              display: 'grid',
              placeItems: 'center',
              bgcolor: alpha(theme.palette.primary.main, 0.12),
              color: 'primary.main'
            }}
          >
            <CustomIcon type='chart' size='s' />
          </Box>
          <Typography variant='subtitle2'>{locales.ai_usage_empty_title}</Typography>
          <Typography variant='body2' color='text.secondary' sx={{ maxWidth: 420 }}>
            {locales.ai_usage_empty_desc}
          </Typography>
        </UsageCardStyled>
      ) : (
        <>
          {/* Hero KPI Strip */}
          <UsageKpiGridStyled>
            <UsageCardStyled data-testid='ai-usage-kpi-tokens'>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                <Typography variant='caption' color='text.secondary'>
                  {locales.ai_usage_total_tokens}
                </Typography>
                {summary.deltaPercent !== undefined ? (
                  <Tooltip title={locales.ai_usage_vs_prev}>
                    <Chip
                      label={`${summary.deltaPercent >= 0 ? '+' : ''}${summary.deltaPercent}%`}
                      sx={{
                        height: 18,
                        fontSize: variables.fontSize.xs,
                        fontVariantNumeric: 'tabular-nums',
                        bgcolor: alpha(
                          summary.deltaPercent > 0 ? theme.palette.warning.main : theme.palette.success.main,
                          0.14
                        ),
                        color: summary.deltaPercent > 0 ? 'warning.main' : 'success.main'
                      }}
                    />
                  </Tooltip>
                ) : null}
              </Box>
              <UsageKpiValueStyled>
                {summary.hasEstimated ? '~' : ''}
                {formatCompactTokens(summary.totalTokens)}
              </UsageKpiValueStyled>
              <Typography variant='caption' color='text.secondary' sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>
                {locales.ai_usage_input}: {formatCompactTokens(summary.inputTokens)} · {locales.ai_usage_output}:{' '}
                {formatCompactTokens(summary.outputTokens)}
              </Typography>
            </UsageCardStyled>

            <UsageCardStyled data-testid='ai-usage-kpi-requests'>
              <Typography variant='caption' color='text.secondary'>
                {locales.ai_usage_requests}
              </Typography>
              <UsageKpiValueStyled>{formatExactTokens(summary.requests)}</UsageKpiValueStyled>
              <Typography variant='caption' color='text.secondary' sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>
                {formatCompactTokens(summary.avgTokensPerRequest)} {locales.ai_usage_avg_per_req}
                {summary.peakDay ? ` · ${locales.ai_usage_peak_day} ${formatDayLabel(summary.peakDay, days)}` : ''}
              </Typography>
            </UsageCardStyled>

            <UsageCardStyled data-testid='ai-usage-kpi-cache'>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                <Typography variant='caption' color='text.secondary'>
                  {locales.ai_usage_cache_savings}
                </Typography>
                {summary.cacheHitRate > 0 ? (
                  <Chip
                    label={`${summary.cacheHitRate}%`}
                    sx={{
                      height: 18,
                      fontSize: variables.fontSize.xs,
                      fontVariantNumeric: 'tabular-nums',
                      bgcolor: alpha(theme.palette.info.main, 0.14),
                      color: 'info.main'
                    }}
                  />
                ) : null}
              </Box>
              <UsageKpiValueStyled>{formatCompactTokens(summary.cachedTokens)}</UsageKpiValueStyled>
              <Typography variant='caption' color='text.secondary' sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>
                {summary.cacheHitRate > 0 ? `${summary.cacheHitRate}% ${locales.ai_usage_hit_rate}` : '—'}
              </Typography>
            </UsageCardStyled>

            <UsageCardStyled data-testid='ai-usage-kpi-reasoning'>
              <Typography variant='caption' color='text.secondary'>
                {locales.ai_usage_reasoning_spend}
              </Typography>
              <UsageKpiValueStyled>
                {summary.estimatedCostUsd > 0
                  ? formatUsd(summary.estimatedCostUsd)
                  : formatCompactTokens(summary.reasoningTokens)}
              </UsageKpiValueStyled>
              <Typography variant='caption' color='text.secondary' sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>
                {locales.ai_usage_reasoning}: {formatCompactTokens(summary.reasoningTokens)}
              </Typography>
            </UsageCardStyled>
          </UsageKpiGridStyled>

          {/* Daily Stacked Bar Chart */}
          <UsageCardStyled data-testid='ai-usage-chart'>
            <UsageHeaderStyled>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                <Typography variant='subtitle2'>{locales.ai_usage_daily_activity}</Typography>
                {metric === 'tokens' ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
                    <LegendDot color={seriesColors.input} label={locales.ai_usage_input} />
                    <LegendDot color={seriesColors.output} label={locales.ai_usage_output} />
                    {summary.cachedTokens > 0 ? (
                      <LegendDot color={seriesColors.cached} label={locales.ai_usage_cached} />
                    ) : null}
                    {summary.reasoningTokens > 0 ? (
                      <LegendDot color={seriesColors.reasoning} label={locales.ai_usage_reasoning} />
                    ) : null}
                  </Box>
                ) : null}
              </Box>

              <UsageSegmentGroupStyled>
                <UsageSegmentButtonStyled
                  active={metric === 'tokens'}
                  onClick={() => setMetric('tokens')}
                  data-testid='ai-usage-metric-tokens'
                >
                  {locales.ai_usage_metric_tokens}
                </UsageSegmentButtonStyled>
                <UsageSegmentButtonStyled
                  active={metric === 'requests'}
                  onClick={() => setMetric('requests')}
                  data-testid='ai-usage-metric-requests'
                >
                  {locales.ai_usage_metric_requests}
                </UsageSegmentButtonStyled>
              </UsageSegmentGroupStyled>
            </UsageHeaderStyled>

            <Box sx={{ width: '100%', height: 210 }}>
              <ResponsiveContainer width='100%' height='100%'>
                <BarChart data={data.daily} margin={{ top: 8, right: 6, left: -14, bottom: 0 }} barCategoryGap='24%'>
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray='3 3'
                    stroke={alpha(theme.palette.text.primary, 0.08)}
                  />
                  <XAxis
                    dataKey='date'
                    tickFormatter={(v: string) => formatDayLabel(v, days)}
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={days > 7 ? 20 : 4}
                  />
                  <YAxis
                    tickFormatter={(v: number) => (metric === 'tokens' ? formatCompactTokens(v) : String(v))}
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <RechartsTooltip
                    cursor={{ fill: alpha(theme.palette.primary.main, 0.06) }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const pt = payload[0].payload as AiUsageDailyPoint;
                      return <DailyTooltipCard point={pt} colors={seriesColors} />;
                    }}
                  />
                  {metric === 'tokens' ? (
                    <>
                      <Bar dataKey={freshInput} stackId='t' fill={seriesColors.input} radius={[0, 0, 0, 0]} />
                      <Bar dataKey={visibleOutput} stackId='t' fill={seriesColors.output} radius={[0, 0, 0, 0]} />
                      {summary.cachedTokens > 0 ? (
                        <Bar dataKey='cachedTokens' stackId='t' fill={seriesColors.cached} radius={[0, 0, 0, 0]} />
                      ) : null}
                      {summary.reasoningTokens > 0 ? (
                        <Bar
                          dataKey='reasoningTokens'
                          stackId='t'
                          fill={seriesColors.reasoning}
                          radius={[3, 3, 0, 0]}
                        />
                      ) : null}
                    </>
                  ) : (
                    <Bar dataKey='requests' fill={seriesColors.input} radius={[4, 4, 0, 0]} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </UsageCardStyled>

          {/* Breakdown by Agent/Provider and by Model */}
          <UsageTwoColStyled>
            <BreakdownCard
              title={locales.ai_usage_by_provider}
              items={data.byProvider}
              mode='provider'
              barColor={seriesColors.input}
              testId='ai-usage-by-provider'
            />
            <BreakdownCard
              title={locales.ai_usage_by_model}
              items={data.byModel}
              mode='model'
              barColor={seriesColors.output}
              testId='ai-usage-by-model'
            />
          </UsageTwoColStyled>

          {/* Effort Impact Comparison */}
          {data.byEffort.length > 0 ? (
            <UsageCardStyled data-testid='ai-usage-by-effort'>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <Typography variant='subtitle2'>{locales.ai_usage_by_effort}</Typography>
                <InfoTooltip title={locales.ai_usage_by_effort_help} />
              </Box>
              <UsageEffortGridStyled>
                {data.byEffort.map((item) => {
                  const pct = Math.max(8, Math.round((item.avgTokensPerRequest / maxEffortAvg) * 100));
                  return (
                    <UsageEffortTileStyled key={item.effort}>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                        <Typography variant='caption' sx={{ fontWeight: 600 }}>
                          {effortLabel(item.effort === 'default' ? '' : item.effort)}
                        </Typography>
                        <Typography
                          variant='caption'
                          color='text.secondary'
                          sx={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {item.requests}×
                        </Typography>
                      </Box>
                      <Typography variant='subtitle2' sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {formatCompactTokens(item.avgTokensPerRequest)}{' '}
                        <Typography component='span' variant='caption' color='text.secondary'>
                          {locales.ai_usage_avg_per_req}
                        </Typography>
                      </Typography>
                      <UsageBarTrackStyled>
                        <UsageBarFillStyled sx={{ width: `${pct}%`, bgcolor: seriesColors.reasoning }} />
                      </UsageBarTrackStyled>
                    </UsageEffortTileStyled>
                  );
                })}
              </UsageEffortGridStyled>
            </UsageCardStyled>
          ) : null}

          {/* Recent Activity */}
          {data.recent.length > 0 ? (
            <UsageCardStyled data-testid='ai-usage-recent'>
              <Typography variant='subtitle2'>{locales.ai_usage_recent}</Typography>
              <Box>
                {data.recent.map((row) => {
                  const pType = asProviderType(row.providerType);
                  return (
                    <UsageRecentRowStyled key={row.id} data-testid='ai-usage-recent-row'>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1 }}>
                        {pType ? <ProviderLogo type={pType} size={16} /> : null}
                        <Typography variant='body2' noWrap sx={{ fontWeight: 500, fontFamily: 'monospace' }}>
                          {row.model}
                        </Typography>
                        {row.effort ? (
                          <Chip label={effortLabel(row.effort)} sx={{ height: 18, fontSize: variables.fontSize.xs }} />
                        ) : null}
                        {row.kind !== 'chat' ? (
                          <Chip
                            variant='outlined'
                            label={kindLabel(row.kind)}
                            sx={{ height: 18, fontSize: variables.fontSize.xs }}
                          />
                        ) : null}
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexShrink: 0 }}>
                        <Typography
                          variant='caption'
                          sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
                          title={`${locales.ai_usage_input}: ${formatExactTokens(row.inputTokens)} · ${locales.ai_usage_output}: ${formatExactTokens(row.outputTokens)}`}
                        >
                          {row.estimated ? '~' : ''}
                          {formatCompactTokens(row.totalTokens)}
                        </Typography>
                        <Typography
                          variant='caption'
                          color='text.secondary'
                          sx={{ width: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatDuration(row.durationMs)}
                        </Typography>
                        <Typography
                          variant='caption'
                          color='text.secondary'
                          sx={{ width: 56, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatRelativeTime(row.createdAt)}
                        </Typography>
                      </Box>
                    </UsageRecentRowStyled>
                  );
                })}
              </Box>
            </UsageCardStyled>
          ) : null}

          {summary.hasEstimated ? (
            <Typography variant='caption' color='text.secondary'>
              ~ {locales.ai_usage_estimated_note}
            </Typography>
          ) : null}
        </>
      )}
    </UsageRootStyled>
  );
}

function LegendDot({ color, label }: { color: string; label: string }): JSX.Element {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
      <Typography variant='caption' color='text.secondary'>
        {label}
      </Typography>
    </Box>
  );
}

function BreakdownCard({
  title,
  items,
  mode,
  barColor,
  testId
}: {
  title: string;
  items: AiUsageBreakdownItem[];
  mode: 'provider' | 'model';
  barColor: string;
  testId: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <UsageCardStyled data-testid={testId}>
      <Typography variant='subtitle2'>{title}</Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        {items.map((item) => {
          const pType = asProviderType(item.providerType ?? item.key);
          const local = isLocalAgent(pType);
          const label = mode === 'provider' && pType ? PROVIDER_NAMES[pType] : item.key;
          return (
            <Box
              key={`${item.providerType ?? ''}-${item.key}`}
              sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.85, minWidth: 0 }}>
                  {pType ? <ProviderLogo type={pType} size={16} /> : null}
                  <Typography
                    variant='body2'
                    noWrap
                    sx={{
                      fontWeight: 500,
                      fontFamily: mode === 'model' ? 'monospace' : undefined,
                      fontSize: mode === 'model' ? variables.fontSize.md : undefined
                    }}
                  >
                    {label}
                  </Typography>
                  {mode === 'provider' && pType ? (
                    <Box
                      component='span'
                      sx={{
                        px: 0.6,
                        py: 0.1,
                        fontSize: variables.fontSize.xxs,
                        fontWeight: 600,
                        borderRadius: variables.radius.small,
                        bgcolor: alpha(local ? theme.palette.info.main : theme.palette.primary.main, 0.12),
                        color: local ? 'info.main' : 'primary.main',
                        flexShrink: 0
                      }}
                    >
                      {local ? locales.ai_usage_badge_agent : locales.ai_usage_badge_api}
                    </Box>
                  ) : null}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                  <Typography variant='caption' sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {formatCompactTokens(item.totalTokens)}
                  </Typography>
                  <Typography
                    variant='caption'
                    color='text.secondary'
                    sx={{ width: 38, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                  >
                    {item.sharePercent}%
                  </Typography>
                </Box>
              </Box>
              <UsageBarTrackStyled>
                <UsageBarFillStyled sx={{ width: `${Math.max(4, item.sharePercent)}%`, bgcolor: barColor }} />
              </UsageBarTrackStyled>
            </Box>
          );
        })}
      </Box>
    </UsageCardStyled>
  );
}

// Cached tokens are part of the input and reasoning tokens part of the output, so the stack shows only the rest of each.
const freshInput = (point: AiUsageDailyPoint): number => Math.max(0, point.inputTokens - point.cachedTokens);
const visibleOutput = (point: AiUsageDailyPoint): number => Math.max(0, point.outputTokens - point.reasoningTokens);

function DailyTooltipCard({
  point,
  colors
}: {
  point: AiUsageDailyPoint;
  colors: { input: string; output: string; cached: string; reasoning: string };
}): JSX.Element {
  return (
    <Box
      sx={{
        p: 1.25,
        borderRadius: 1.5,
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
        boxShadow: 3,
        minWidth: 180,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.5
      }}
    >
      <Typography variant='caption' sx={{ fontWeight: 600 }}>
        {formatFullDate(point.date)}
      </Typography>
      <TooltipRow color={colors.input} label={locales.ai_usage_input} value={formatExactTokens(point.inputTokens)} />
      <TooltipRow color={colors.output} label={locales.ai_usage_output} value={formatExactTokens(point.outputTokens)} />
      {point.cachedTokens > 0 ? (
        <TooltipRow
          color={colors.cached}
          label={locales.ai_usage_cached}
          value={formatExactTokens(point.cachedTokens)}
        />
      ) : null}
      {point.reasoningTokens > 0 ? (
        <TooltipRow
          color={colors.reasoning}
          label={locales.ai_usage_reasoning}
          value={formatExactTokens(point.reasoningTokens)}
        />
      ) : null}
      <Box
        sx={{
          pt: 0.5,
          mt: 0.25,
          borderTop: '1px solid',
          borderColor: 'divider',
          display: 'flex',
          justifyContent: 'space-between',
          gap: 1.5
        }}
      >
        <Typography variant='caption' color='text.secondary'>
          {point.requests} {locales.ai_usage_requests.toLowerCase()}
        </Typography>
        <Typography variant='caption' sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
          {point.costUsd > 0 ? formatUsd(point.costUsd) : formatCompactTokens(point.totalTokens)}
        </Typography>
      </Box>
    </Box>
  );
}

function TooltipRow({ color, label, value }: { color: string; label: string; value: string }): JSX.Element {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
      <LegendDot color={color} label={label} />
      <Typography variant='caption' sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </Typography>
    </Box>
  );
}
