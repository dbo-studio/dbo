import { connectionDriver } from '@/core/db/connectionAliases';

export type SqlToken = {
  kind: 'word' | 'quoted' | 'string' | 'comment' | 'number' | 'punct';
  text: string;
  start: number;
  end: number;
  /** A quote or comment that is never closed. */
  open: boolean;
};

const patterns = new Map<string, RegExp>();

function tokenPattern(connectionType: string | undefined): RegExp {
  const driver = connectionDriver(connectionType) ?? '';
  const cached = patterns.get(driver);
  if (cached) return cached;

  const backslash = driver === 'mysql' || driver === 'clickhouse';
  const pattern = new RegExp(
    [
      `(?<comment>--[^\\n]*${driver === 'mysql' ? '|#[^\\n]*' : ''}|/\\*[\\s\\S]*?\\*/)`,
      `(?<string>[eE]'(?:[^'\\\\]|\\\\[\\s\\S]|'')*'|${backslash ? "'(?:[^'\\\\]|\\\\[\\s\\S]|'')*'" : "'(?:[^']|'')*'"}${
        driver === 'postgresql' ? '|(?<tag>\\$(?:[a-zA-Z_]\\w*)?\\$)[\\s\\S]*?\\k<tag>' : ''
      })`,
      `(?<quoted>"(?:[^"]|"")*"|\`[^\`]*\`${driver === 'sqlserver' ? '|\\[[^\\]\\n]*\\]' : ''})`,
      `(?<open>'[\\s\\S]*|/\\*[\\s\\S]*|["\`][^\\n]*)`,
      `(?<word>[\\p{L}_@][\\p{L}\\p{M}\\p{N}_$]*)`,
      `(?<number>\\d[\\w.]*)`,
      `[^\\s]`
    ].join('|'),
    'gu'
  );
  patterns.set(driver, pattern);
  return pattern;
}

export function tokenizeSql(sql: string, connectionType?: string): SqlToken[] {
  return Array.from(sql.matchAll(tokenPattern(connectionType)), (match) => {
    const text = match[0];
    const groups = match.groups ?? {};
    const open = groups.open !== undefined;
    let kind: SqlToken['kind'] = 'punct';
    if (groups.word) kind = 'word';
    else if (groups.number) kind = 'number';
    else if (groups.comment || (open && text.startsWith('/'))) kind = 'comment';
    else if (groups.string || (open && text.startsWith("'"))) kind = 'string';
    else if (groups.quoted || open) kind = 'quoted';
    return { kind, text, start: match.index, end: match.index + text.length, open };
  });
}

/** The name a word or quoted identifier stands for. */
export function identifierName(token: SqlToken): string {
  if (token.kind !== 'quoted') return token.text;
  const quote = token.text[0] === '[' ? ']' : token.text[0];
  const inner = token.text.slice(1, token.open ? undefined : -1);
  return inner.replaceAll(quote + quote, quote);
}
