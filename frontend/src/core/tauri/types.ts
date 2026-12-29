export enum Command {
  getBackendHost = 'get_backend_host',
  restartBackend = 'restart_backend',
  takePendingOpenFiles = 'take_pending_open_files',
  readSqlFile = 'read_sql_file',
  writeSqlFile = 'write_sql_file',
  statSqlFile = 'stat_sql_file',
  chooseSqlFiles = 'choose_sql_files',
  chooseSqlDestination = 'choose_sql_destination',
  sqlRecovery = 'sql_recovery',
  sqlDirty = 'sql_dirty',
  resolveSqlExit = 'resolve_sql_exit',
  recentSqlFiles = 'recent_sql_files',
  setWindowToolbar = 'set_window_toolbar'
}

export enum ServerEvent {
  MenuAction = 'menu://action',
  OpenFiles = 'file://open',
  SidecarFailed = 'sidecar://failed'
}

export type MenuActionPayload = {
  id: string;
};

export type SidecarFailedPayload = {
  reason: string;
};

export type SqlFileInfo = { path: string; mtimeMs: number; readOnly: boolean };
export type SqlFormat = { encoding: 'utf-8' | 'utf-8-bom'; eol: 'LF' | 'CRLF' | 'CR' };
export type SqlDocument = SqlFileInfo & SqlFormat & { text: string };
