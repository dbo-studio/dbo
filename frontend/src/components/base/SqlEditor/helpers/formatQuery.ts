import { connectionDriver, type ConnectionDriver } from '@/core/db/connectionAliases';
import { tools } from '@/core/utils';
import locales from '@/locales';
import { toast } from 'sonner';
import type { SqlLanguage } from 'sql-formatter';

const LANGUAGES: Partial<Record<ConnectionDriver, SqlLanguage>> = {
  postgresql: 'postgresql',
  mysql: 'mysql',
  sqlite: 'sqlite',
  sqlserver: 'transactsql',
  clickhouse: 'clickhouse'
};

/** Formats in the connection's dialect. SQL the formatter cannot read comes back unchanged. */
export function formatQuery(sql: string, connectionType: string | undefined): string {
  const driver = connectionDriver(connectionType);
  try {
    return tools.formatSql(sql, (driver && LANGUAGES[driver]) ?? 'sql');
  } catch {
    toast.error(locales.format_failed);
    return sql;
  }
}
