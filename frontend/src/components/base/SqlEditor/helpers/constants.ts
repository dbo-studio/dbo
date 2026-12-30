import { connectionDriver, type ConnectionDriver } from '@/core/db/connectionAliases';

export const themes = ['github-light', 'github-dark'];

export const CompletionItemKind = {
  Function: 1,
  Variable: 4,
  Field: 3,
  Reference: 21,
  Struct: 6,
  Interface: 7,
  Module: 8,
  Keyword: 17,
  Text: 18
} as const;

export const CompletionItemInsertTextRule = {
  InsertAsSnippet: 4
} as const;

export const MarkerSeverity = {
  Hint: 1,
  Info: 2,
  Warning: 4,
  Error: 8
} as const;

export const DEBOUNCE_DELAYS = {
  inlineAITrigger: 500,
  inlineAIProvider: 300,
  sqlValidation: 500,
  liveCheck: 1000
} as const;

export const MIN_TEXT_LENGTH_FOR_AI = 10;

/** What a statement can start with. */
export const SQL_STATEMENTS = ['SELECT', 'INSERT INTO', 'UPDATE', 'DELETE FROM', 'WITH', 'CREATE TABLE', 'CREATE VIEW', 'CREATE INDEX', 'CREATE', 'ALTER TABLE', 'DROP TABLE', 'DROP', 'TRUNCATE TABLE', 'EXPLAIN', 'BEGIN', 'COMMIT', 'ROLLBACK', 'GRANT', 'REVOKE'] as const; // prettier-ignore

/** What can start or modify a value. */
export const SQL_VALUE_KEYWORDS = ['DISTINCT', 'CASE', 'WHEN', 'NOT', 'NULL', 'TRUE', 'FALSE', 'EXISTS', 'ALL', 'ANY', 'SOME', 'SELECT', 'INTERVAL', 'DEFAULT', 'FROM'] as const; // prettier-ignore

/** What can follow a finished table or value, most common first. */
export const SQL_KEYWORDS = ['FROM', 'WHERE', 'JOIN', 'LEFT JOIN', 'INNER JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN', 'ON', 'AND', 'OR', 'GROUP BY', 'ORDER BY', 'LIMIT', 'OFFSET', 'HAVING', 'AS', 'IN', 'NOT IN', 'IS NULL', 'IS NOT NULL', 'IS', 'NOT', 'NULL', 'LIKE', 'NOT LIKE', 'ILIKE', 'BETWEEN', 'ASC', 'DESC', 'NULLS FIRST', 'NULLS LAST', 'SET', 'VALUES', 'SELECT', 'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT', 'USING', 'THEN', 'ELSE', 'WHEN', 'END', 'OVER', 'PARTITION BY', 'RETURNING', 'ON CONFLICT', 'ON DUPLICATE KEY UPDATE', 'FOR UPDATE', 'WITH', 'TABLE', 'VIEW', 'INDEX', 'COLUMN', 'ADD COLUMN', 'DROP COLUMN', 'RENAME TO', 'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'UNIQUE', 'CHECK', 'DEFAULT', 'NOT NULL', 'CONSTRAINT', 'CASCADE', 'IF EXISTS', 'IF NOT EXISTS'] as const; // prettier-ignore

type SqlFunction = { name: string; args: string };

const fn = (name: string, args = ''): SqlFunction => ({ name, args });

const COMMON_FUNCTIONS = [
  fn('COUNT', 'column'),
  fn('SUM', 'column'),
  fn('AVG', 'column'),
  fn('MIN', 'column'),
  fn('MAX', 'column'),
  fn('COALESCE', 'value, fallback'),
  fn('NULLIF', 'value, other'),
  fn('CAST', 'value AS type'),
  fn('CONCAT', 'value, other'),
  fn('UPPER', 'text'),
  fn('LOWER', 'text'),
  fn('TRIM', 'text'),
  fn('REPLACE', 'text, from, to'),
  fn('ROUND', 'number, decimals'),
  fn('ABS', 'number'),
  fn('ROW_NUMBER'),
  fn('RANK'),
  fn('DENSE_RANK'),
  fn('LAG', 'column'),
  fn('LEAD', 'column')
];

const DRIVER_FUNCTIONS: Partial<Record<ConnectionDriver, SqlFunction[]>> = {
  postgresql: [
    fn('NOW'),
    fn('DATE_TRUNC', "'day', timestamp"),
    fn('EXTRACT', 'field FROM timestamp'),
    fn('AGE', 'timestamp'),
    fn('TO_CHAR', 'value, format'),
    fn('TO_DATE', 'text, format'),
    fn('TO_TIMESTAMP', 'seconds'),
    fn('SUBSTRING', 'text, start, length'),
    fn('LENGTH', 'text'),
    fn('SPLIT_PART', 'text, delimiter, index'),
    fn('REGEXP_REPLACE', 'text, pattern, replacement'),
    fn('STRING_AGG', 'column, separator'),
    fn('ARRAY_AGG', 'column'),
    fn('ARRAY_LENGTH', 'array, dimension'),
    fn('UNNEST', 'array'),
    fn('JSONB_AGG', 'value'),
    fn('JSONB_BUILD_OBJECT', 'key, value'),
    fn('GENERATE_SERIES', 'start, stop'),
    fn('GREATEST', 'value, other'),
    fn('LEAST', 'value, other'),
    fn('CEIL', 'number'),
    fn('FLOOR', 'number'),
    fn('MOD', 'number, divisor'),
    fn('RANDOM')
  ],
  mysql: [
    fn('NOW'),
    fn('CURDATE'),
    fn('DATE', 'value'),
    fn('DATE_FORMAT', 'date, format'),
    fn('DATE_ADD', 'date, INTERVAL 1 DAY'),
    fn('DATE_SUB', 'date, INTERVAL 1 DAY'),
    fn('DATEDIFF', 'end, start'),
    fn('TIMESTAMPDIFF', 'unit, start, end'),
    fn('YEAR', 'date'),
    fn('MONTH', 'date'),
    fn('DAY', 'date'),
    fn('IFNULL', 'value, fallback'),
    fn('IF', 'condition, yes, no'),
    fn('CONCAT_WS', 'separator, value'),
    fn('SUBSTRING', 'text, start, length'),
    fn('CHAR_LENGTH', 'text'),
    fn('LENGTH', 'text'),
    fn('GROUP_CONCAT', 'column'),
    fn('JSON_EXTRACT', 'json, path'),
    fn('GREATEST', 'value, other'),
    fn('LEAST', 'value, other'),
    fn('CEIL', 'number'),
    fn('FLOOR', 'number'),
    fn('MOD', 'number, divisor'),
    fn('RAND')
  ],
  sqlite: [
    fn('DATE', 'value'),
    fn('TIME', 'value'),
    fn('DATETIME', 'value'),
    fn('STRFTIME', 'format, value'),
    fn('JULIANDAY', 'value'),
    fn('IFNULL', 'value, fallback'),
    fn('IIF', 'condition, yes, no'),
    fn('SUBSTR', 'text, start, length'),
    fn('LENGTH', 'text'),
    fn('INSTR', 'text, search'),
    fn('GROUP_CONCAT', 'column'),
    fn('JSON_EXTRACT', 'json, path'),
    fn('RANDOM')
  ],
  sqlserver: [
    fn('GETDATE'),
    fn('DATEADD', 'day, 1, date'),
    fn('DATEDIFF', 'day, start, end'),
    fn('DATEPART', 'part, date'),
    fn('FORMAT', 'value, format'),
    fn('CONVERT', 'type, value'),
    fn('ISNULL', 'value, fallback'),
    fn('IIF', 'condition, yes, no'),
    fn('SUBSTRING', 'text, start, length'),
    fn('LEN', 'text'),
    fn('CHARINDEX', 'search, text'),
    fn('STRING_AGG', 'column, separator'),
    fn('CEILING', 'number'),
    fn('FLOOR', 'number'),
    fn('NEWID')
  ],
  clickhouse: [
    fn('now'),
    fn('today'),
    fn('toDate', 'value'),
    fn('toDateTime', 'value'),
    fn('toStartOfDay', 'time'),
    fn('toStartOfHour', 'time'),
    fn('toStartOfMonth', 'time'),
    fn('dateDiff', "'day', start, end"),
    fn('formatDateTime', 'time, format'),
    fn('toString', 'value'),
    fn('if', 'condition, yes, no'),
    fn('uniq', 'column'),
    fn('uniqExact', 'column'),
    fn('countIf', 'condition'),
    fn('sumIf', 'column, condition'),
    fn('quantile(0.95)', 'column'),
    fn('groupArray', 'column'),
    fn('arrayJoin', 'array'),
    fn('substring', 'text, start, length'),
    fn('length', 'text')
  ]
};

export const sqlFunctionsFor = (connectionType: string | undefined): SqlFunction[] => {
  const driver = connectionDriver(connectionType);
  return [...COMMON_FUNCTIONS, ...((driver && DRIVER_FUNCTIONS[driver]) ?? [])];
};
