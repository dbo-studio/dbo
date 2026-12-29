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
  rememberSqlFile = 'remember_sql_file',
  pinRecentSqlFile = 'pin_recent_sql_file',
  clearRecentSqlFiles = 'clear_recent_sql_files',
  scriptFolders = 'script_folders',
  addScriptFolder = 'add_script_folder',
  removeScriptFolder = 'remove_script_folder',
  listScripts = 'list_scripts',
  indexScripts = 'index_scripts',
  createScript = 'create_script',
  renameScript = 'rename_script',
  deleteScript = 'delete_script',
  revealScript = 'reveal_script',
  setWindowToolbar = 'set_window_toolbar'
}

export enum ServerEvent {
  MenuAction = 'menu://action',
  OpenFiles = 'file://open',
  ScriptsChanged = 'scripts://changed',
  SidecarFailed = 'sidecar://failed'
}

export type MenuActionPayload = {
  id: string;
};

export type SidecarFailedPayload = {
  reason: string;
};

export type SqlFileInfo = { path: string; mtimeMs: number; readOnly: boolean };
export type SqlFormat = {
  /** `other` opens read-only until it is converted to UTF-8. */
  encoding: 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'other';
  eol: 'LF' | 'CRLF' | 'CR';
  /** Best guess at the name of an `other` encoding. */
  detected?: string;
};
export type RecentSqlFile = { path: string; pinned: boolean };
export type ScriptEntry = { path: string; name: string; dir: boolean };
export type SqlDocument = SqlFileInfo & SqlFormat & { text: string };
