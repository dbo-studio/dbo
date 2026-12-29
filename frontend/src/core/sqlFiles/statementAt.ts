// Quoted text and comments, in which a semicolon does not end a statement.
// shortcut: reads \' as the end of a string, use the driver's dialect if MySQL backslash escapes matter.
const SKIP = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\/|\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$|;/g;

/** The statement the cursor is in. Right after a semicolon it is still the one before it. */
export const statementAt = (sql: string, offset: number): string => {
  let start = 0;
  for (const match of sql.matchAll(SKIP)) {
    if (match[0] !== ';') continue;
    const end = match.index + 1;
    const rest = sql.slice(end, offset);
    if (offset <= end || (!rest.trim() && !rest.includes('\n'))) return sql.slice(start, end).trim();
    start = end;
  }
  return sql.slice(start).trim();
};
