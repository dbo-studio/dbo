import type { ConnectionDriver } from '@/core/db/connectionAliases';

export type SqlEngine = Exclude<ConnectionDriver, 'mongodb' | 'redis' | 'elasticsearch'>;
export type Relation = { name: string; schema?: string; columns: string[] };
export type Join = { table: Relation; kind: 'LEFT' | 'INNER'; keys: { left: string; right: string }[] };
export type Column = { id: string; alias: string; name: string; label: string };
export const methods = ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'] as const;
export type Measure = { key: string; fn: (typeof methods)[number]; column: string };
export const operators = ['=', '<>', '>', '>=', '<', '<=', 'LIKE', 'IS NULL', 'IS NOT NULL'] as const;
export type Rule = { key: string; column: string; op: (typeof operators)[number]; value: string };
export const buckets = ['none', 'day', 'week', 'month', 'quarter', 'year'] as const;
export type Bucket = (typeof buckets)[number];
export type BuilderState = {
  source: Relation;
  joins: Join[];
  fields: string[];
  groups: string[];
  measures: Measure[];
  filters: Rule[];
  bucket: Bucket;
  sort: string;
  descending: boolean;
  limit: string;
};
export type BuiltReport = { sql: string; params: Record<string, string> };

const identifier = (engine: SqlEngine, name: string): string => {
  if (engine === 'mysql' || engine === 'clickhouse') return '`' + name.replaceAll('`', '``') + '`';
  if (engine === 'sqlserver') return '[' + name.replaceAll(']', ']]') + ']';
  return '"' + name.replaceAll('"', '""') + '"';
};

export function sourceSQL(engine: SqlEngine, table: Relation): string {
  const name = identifier(engine, table.name);
  return table.schema ? identifier(engine, table.schema) + '.' + name : name;
}

export function reportColumns(source: Relation, joins: Join[]): Column[] {
  return [source, ...joins.map((item) => item.table)].flatMap((table, index) =>
    table.columns.map((name, i) => ({
      name,
      alias: 't' + index,
      id: index + ':' + i,
      label: index ? table.name + '.' + name : name
    }))
  );
}

// Buckets have a stable ISO day as their label. Weeks begin on Monday.
function bucketSQL(engine: SqlEngine, field: string, bucket: Bucket): string {
  if (bucket === 'none') return field;
  const month = bucket === 'month' ? '%Y-%m-01' : '%Y-01-01';
  switch (engine) {
    case 'sqlite':
      if (bucket === 'day') return `date(${field})`;
      if (bucket === 'week') return `date(${field}, '-6 days', 'weekday 1')`;
      if (bucket === 'quarter')
        return `date(${field}, 'start of year', printf('+%d months', ((CAST(strftime('%m', ${field}) AS INTEGER) - 1) / 3) * 3))`;
      return `strftime('${month}', ${field})`;
    case 'postgresql':
      return `CAST(date_trunc('${bucket}', ${field}) AS date)`;
    case 'mysql':
      if (bucket === 'day') return `DATE(${field})`;
      if (bucket === 'week') return `DATE_SUB(DATE(${field}), INTERVAL WEEKDAY(${field}) DAY)`;
      if (bucket === 'quarter')
        return `DATE_ADD(MAKEDATE(YEAR(${field}), 1), INTERVAL (QUARTER(${field}) - 1) QUARTER)`;
      return `DATE_FORMAT(${field}, '${month}')`;
    case 'sqlserver':
      if (bucket === 'week') return `CAST(DATEADD(day, -((DATEDIFF(day, 0, ${field}) % 7 + 7) % 7), ${field}) AS date)`;
      return `CAST(DATEADD(${bucket}, DATEDIFF(${bucket}, 0, ${field}), 0) AS date)`;
    case 'clickhouse':
      if (bucket === 'day') return `toDate(${field})`;
      if (bucket === 'week') return `toMonday(${field})`;
      return `toStartOf${bucket.charAt(0).toUpperCase() + bucket.slice(1)}(toDate(${field}))`;
  }
}

export const outputNames = (draft: BuilderState, columns: Column[]): string[] => {
  const summarized = draft.measures.length > 0 || draft.groups.length > 0;
  const selected = summarized ? draft.groups : draft.fields;
  const names = selected.map((id) => columns.find((item) => item.id === id)?.name ?? '');
  if (summarized)
    names.push(
      ...draft.measures.map(
        (metric) =>
          metric.fn.toLowerCase() +
          '_' +
          (metric.column === '*' ? 'rows' : columns.find((item) => item.id === metric.column)?.name)
      )
    );
  const used = new Set<string>();
  return names.map((name) => {
    let label = name;
    let i = 1;
    while (used.has(label.toLowerCase())) label = name + '_' + ++i;
    used.add(label.toLowerCase());
    return label;
  });
};

/** SQL structure comes from live metadata and fixed choices. Values go through the report binder. */
export function compileReport(engine: SqlEngine, draft: BuilderState): BuiltReport | undefined {
  if (!draft.source.name || !/^\d+$/.test(draft.limit) || Number(draft.limit) < 1 || Number(draft.limit) > 10000)
    return;
  const columns = reportColumns(draft.source, draft.joins);
  const field = (id: string): string => {
    const found = columns.find((item) => item.id === id);
    return found ? found.alias + '.' + identifier(engine, found.name) : '';
  };
  const names = outputNames(draft, columns);
  const projection: string[] = [];
  const groups: string[] = [];
  const aggregate = !!draft.groups.length || !!draft.measures.length;
  for (const [index, id] of (aggregate ? draft.groups : draft.fields).entries()) {
    const expr = field(id);
    if (!expr) return;
    const grouped = index === 0 && aggregate ? bucketSQL(engine, expr, draft.bucket) : expr;
    projection.push(grouped);
    if (aggregate) groups.push(grouped);
  }
  for (const measure of draft.measures) {
    const key = measure.column === '*' && measure.fn === 'COUNT' ? '*' : field(measure.column);
    if (!key || !methods.includes(measure.fn)) return;
    projection.push(`${measure.fn}(${key})`);
  }
  const params: Record<string, string> = {};
  const limit = Number(draft.limit);
  const top = engine === 'sqlserver' ? `TOP (${limit}) ` : '';
  const select = projection.map((sql, i) => sql + ' AS ' + identifier(engine, names[i])).join(', ');
  const lines = [`SELECT ${top}${select || 't0.*'}`, `FROM ${sourceSQL(engine, draft.source)} AS t0`];
  for (const [index, join] of draft.joins.entries()) {
    if (!join.keys.length || !['LEFT', 'INNER'].includes(join.kind)) return;
    const alias = 't' + (index + 1);
    const pairs = join.keys.map(
      (item) => 't0.' + identifier(engine, item.left) + ' = ' + alias + '.' + identifier(engine, item.right)
    );
    lines.push(`${join.kind} JOIN ${sourceSQL(engine, join.table)} AS ${alias} ON ${pairs.join(' AND ')}`);
  }
  const conditions: string[] = [];
  for (const [index, rule] of draft.filters.entries()) {
    const expression = field(rule.column);
    if (!expression || !operators.includes(rule.op)) return;
    let predicate = expression + ' ' + rule.op;
    if (!rule.op.endsWith('NULL')) {
      if (!rule.value.trim()) return;
      const name = 'filter_' + (index + 1);
      params[name] = rule.value;
      predicate += ' {{' + name + '}}';
    }
    conditions.push(predicate);
  }
  if (conditions.length) lines.push('WHERE ' + conditions.join(' AND '));
  if (groups.length) lines.push('GROUP BY ' + groups.join(', '));
  const order = names.indexOf(draft.sort);
  if (order !== -1) lines.push('ORDER BY ' + String(order + 1) + (draft.descending ? ' DESC' : ' ASC'));
  if (engine !== 'sqlserver') lines.push('LIMIT ' + limit);
  return { sql: lines.join('\n'), params };
}
