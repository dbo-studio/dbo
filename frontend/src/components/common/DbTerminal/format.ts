import type { CliResult } from '@/api/cli/types';
import locales from '@/locales';

export const ESC = '\u001b[';
export const red = (s: string): string => `${ESC}31m${s}${ESC}0m`;
export const green = (s: string): string => `${ESC}32m${s}${ESC}0m`;
export const yellow = (s: string): string => `${ESC}33m${s}${ESC}0m`;
export const magenta = (s: string): string => `${ESC}35m${s}${ESC}0m`;
export const cyan = (s: string): string => `${ESC}36m${s}${ESC}0m`;
export const dim = (s: string): string => `${ESC}2m${s}${ESC}0m`;
export const bold = (s: string): string => `${ESC}1m${s}${ESC}0m`;

/**
 * Database values are untrusted: a cell holding an escape sequence could move the cursor, rewrite earlier lines or
 * set the terminal title. Everything that came from the server is stripped of control characters before it is
 * written; only the escape codes this file adds itself reach the terminal.
 */
export function sanitize(s: string): string {
  // Bidi controls would let a value reorder the text around it.
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '�');
}

const CELL_MAX = 60;

function cell(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  const text = typeof v === 'string' ? v : JSON.stringify(v);
  const flat = sanitize(text.replace(/[\r\n\t]+/g, ' '));
  return flat.length > CELL_MAX ? `${flat.slice(0, CELL_MAX - 1)}…` : flat;
}

/** psql-like aligned table. */
function table(columns: string[], rows: unknown[][]): string[] {
  const cells = rows.map((r) => r.map(cell));
  const heads = columns.map(sanitize);
  const widths = heads.map((h, i) => Math.max(h.length, ...cells.map((r) => (r[i] ?? '').length)));
  const line = (r: string[]): string => r.map((c, i) => c.padEnd(widths[i])).join(' | ');

  return [bold(line(heads)), widths.map((w) => '-'.repeat(w)).join('-+-'), ...cells.map(line)];
}

/** redis-cli style rendering of a reply: numbered arrays, quoted strings, (nil). */
export function formatValue(v: unknown, indent = ''): string {
  if (v === null || v === undefined) return '(nil)';
  if (typeof v === 'number') return `(integer) ${v}`;
  if (typeof v === 'string') return sanitize(JSON.stringify(v));
  if (Array.isArray(v)) {
    if (v.length === 0) return '(empty array)';
    return v.map((e, i) => `${i === 0 ? '' : indent}${i + 1}) ${formatValue(e, `${indent}   `)}`).join('\n');
  }
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, e], i) => `${i === 0 ? '' : indent}${sanitize(JSON.stringify(k))} => ${formatValue(e, `${indent}  `)}`)
      .join('\n');
  }
  return sanitize(JSON.stringify(v));
}

type ElasticAnswer = { method: string; path: string; status: number; body: string; error?: string };
const isElasticAnswer = (v: unknown): v is ElasticAnswer =>
  !!v && typeof v === 'object' && 'method' in v && 'status' in v && 'body' in v;

/** An answer of Elasticsearch: its status line, then the body as readable JSON. */
function formatElastic(res: ElasticAnswer): string[] {
  let body = res.body;
  try {
    body = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    /* plain text */
  }
  const status = `${res.method} ${res.path} ${res.status}`;
  const lines = body.split('\n').map(sanitize);
  return [res.error ? red(sanitize(`${status}: ${res.error}`)) : dim(sanitize(status)), ...lines];
}

/** Lines to print for a result; the terminal joins them with CRLF. */
export function formatResult(res: CliResult): string[] {
  if (Array.isArray(res.output) && res.output.length > 0 && res.output.every(isElasticAnswer)) {
    return res.output.flatMap(formatElastic);
  }
  if (res.kind === 'value') return formatValue(res.output).split('\n');

  if (!res.columns?.length) return [dim('OK')];

  // Statements without a result set (DDL, INSERT, errors) come back as one Query | Message | Duration row.
  const shape = res.columns.map((c) => c.toLowerCase()).join(',');
  if (shape === 'query,message,duration' && res.rows?.length) {
    return res.rows.map((r) => {
      const message = sanitize(typeof r[1] === 'string' ? r[1] : '');
      const seconds = Number(r[2]);
      const took = Number.isFinite(seconds) ? ` ${dim(`(${(seconds * 1000).toFixed(1)} ms)`)}` : '';
      return message.toLowerCase() === 'ok' ? `${green('OK')}${took}` : red(message);
    });
  }

  const lines = table(res.columns, res.rows ?? []);
  const footer = res.truncated
    ? locales.cli_more_rows.replace('{count}', String(res.rowCount))
    : res.rowCount === 1
      ? locales.cli_row_one
      : locales.cli_rows.replace('{count}', String(res.rowCount));

  return [...lines, dim(`(${footer})`)];
}
