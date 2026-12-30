import { tokenizeSql, type SqlToken } from './sqlTokenizer';

export type SqlValidationError = { message: string; start: number; end: number };

const CLOSES: Record<string, string> = { ')': '(', ']': '[' };
const PAIR_NAMES: Record<string, string> = { '(': 'parenthesis', '[': 'bracket' };
const OPEN_NAMES: Record<string, string> = {
  "'": 'Unmatched single quote',
  '"': 'Unmatched double quote',
  '`': 'Unmatched backtick',
  '/': 'Comment is never closed'
};
const NEVER_TWICE = /^(?:select|from|where)$/i;

/** Marks only what no engine accepts; everything else is left to the database. */
export function validateSql(sql: string, connectionType?: string): SqlValidationError[] {
  const errors: SqlValidationError[] = [];
  const opened: SqlToken[] = [];
  let previous: SqlToken | undefined;

  for (const token of tokenizeSql(sql, connectionType)) {
    const at = { start: token.start, end: token.start + 1 };
    if (token.open) errors.push({ message: OPEN_NAMES[token.text[0]], ...at });
    if (token.kind === 'comment') continue;

    if (token.text in PAIR_NAMES) {
      opened.push(token);
    } else if (token.text in CLOSES) {
      if (opened.at(-1)?.text === CLOSES[token.text]) opened.pop();
      else errors.push({ message: `Unmatched closing ${PAIR_NAMES[CLOSES[token.text]]}`, ...at });
    }

    if (previous && NEVER_TWICE.test(token.text) && same(previous, token)) {
      errors.push({ message: `Duplicate ${token.text.toUpperCase()} keyword`, start: token.start, end: token.end });
    }
    previous = token;
  }

  // An open quote already swallowed the brackets after it.
  if (!errors.length) {
    opened.forEach(({ text, start }) =>
      errors.push({ message: `Unmatched opening ${PAIR_NAMES[text]}`, start, end: start + 1 })
    );
  }
  return errors;
}

function same(a: SqlToken, b: SqlToken): boolean {
  return a.text.toLowerCase() === b.text.toLowerCase();
}
