import { splitStatements } from './queryErrorMark';
import { tokenizeSql } from './sqlTokenizer';

/** Statements that leave the next one's names as they are. */
const KEEPS_NAMES = /^(?:select|with|insert|update|delete|merge|replace|values|explain|show|describe|desc)$/i;
/** Checking a pasted data dump on every edit is not worth its traffic. */
const MAX_LENGTH = 50_000;

/** The last statement that starts before the cursor. */
export function statementIndexAt(statements: { start: number }[], cursor: number): number {
  return Math.max(
    statements.findLastIndex(({ start }) => start <= cursor),
    0
  );
}

/** The statement at the cursor, unless an earlier one (CREATE, USE, SET) decides whether it is right. */
export function checkableStatement(
  text: string,
  cursor: number,
  connectionType?: string
): { query: string; at: number } | undefined {
  const statements = splitStatements(text, connectionType);
  const index = statementIndexAt(statements, cursor);
  const statement = statements[index];
  if (!statement || statement.end - statement.start > MAX_LENGTH) return undefined;

  const depends = statements.slice(0, index).some(({ start, end }) => {
    const words = tokenizeSql(text.slice(start, end), connectionType).filter(({ kind }) => kind !== 'comment');
    const makesTable =
      !/^insert|^merge|^replace/i.test(words[0].text) && words.some(({ text }) => /^into$/i.test(text));
    return !KEEPS_NAMES.test(words[0].text) || makesTable;
  });
  return depends ? undefined : { query: text.slice(statement.start, statement.end), at: statement.start };
}
