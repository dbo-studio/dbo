export const ELASTIC_METRICS = ['count', 'avg', 'sum', 'min', 'max', 'cardinality'] as const;
export type ElasticMetric = (typeof ELASTIC_METRICS)[number];
export const ELASTIC_INTERVALS = ['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'] as const;
export type ElasticInterval = (typeof ELASTIC_INTERVALS)[number];

export type ElasticAggregation = {
  /** terms: one row per value; date_histogram: one row per period; none: one number over every document. */
  group: 'none' | 'terms' | 'date_histogram';
  field: string;
  interval: ElasticInterval;
  size: number;
  metric: ElasticMetric;
  metricField: string;
};

type Bucket = { key: string | number; key_as_string?: string; doc_count: number; value?: { value: number | null } };
export type ElasticAggregationResult = {
  hits?: { total?: number | { value: number } };
  aggregations?: { group?: { buckets: Bucket[] }; value?: { value: number | null } };
};

/** The search body of an aggregation. The names `group` and `value` are also the columns of its result. */
export function aggregationBody(a: ElasticAggregation, query: unknown): Record<string, unknown> {
  const metric = a.metric === 'count' ? undefined : { value: { [a.metric]: { field: a.metricField } } };
  if (a.group === 'none') return { size: 0, track_total_hits: true, query, ...(metric ? { aggs: metric } : {}) };

  const group =
    a.group === 'terms'
      ? { terms: { field: a.field, size: a.size } }
      : { date_histogram: { field: a.field, calendar_interval: a.interval, min_doc_count: 0 } };

  return { size: 0, query, aggs: { group: { ...group, ...(metric ? { aggs: metric } : {}) } } };
}

export function aggregationRows(a: ElasticAggregation, result: ElasticAggregationResult): Record<string, unknown>[] {
  const buckets = result.aggregations?.group?.buckets;
  if (!buckets) {
    const total = result.hits?.total;
    const count = typeof total === 'object' ? total.value : (total ?? 0);
    return [{ value: a.metric === 'count' ? count : (result.aggregations?.value?.value ?? null) }];
  }
  return buckets.map((b) => ({
    group: b.key_as_string ?? b.key,
    count: b.doc_count,
    ...(a.metric === 'count' ? {} : { value: b.value?.value ?? null })
  }));
}
