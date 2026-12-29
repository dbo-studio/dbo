import { invoke } from './helpers';
import {
  Command,
  type RecentSqlFile,
  type ScriptEntry,
  type SqlDocument,
  type SqlFileInfo,
  type SqlFormat
} from './types';

export type SqlDraft = { id: string; text: string; tab: import('@/types').EditorTabType };

export const commands = {
  sqlRecovery: (scope: string, drafts?: SqlDraft[]): Promise<SqlDraft[]> =>
    invoke(Command.sqlRecovery, { scope, drafts }) as Promise<SqlDraft[]>,
  sqlDirty: (dirty: boolean): Promise<void> => invoke(Command.sqlDirty, { dirty }) as Promise<void>,
  resolveSqlExit: (allow: boolean): Promise<void> => invoke(Command.resolveSqlExit, { allow }) as Promise<void>,
  getBackendHost: (): Promise<string> => invoke(Command.getBackendHost) as Promise<string>,
  restartBackend: (): Promise<void> => invoke(Command.restartBackend) as Promise<void>,
  takePendingOpenFiles: (): Promise<string[]> => invoke(Command.takePendingOpenFiles) as Promise<string[]>,
  chooseSqlFiles: (): Promise<string[]> => invoke(Command.chooseSqlFiles) as Promise<string[]>,
  chooseSqlDestination: (name: string): Promise<string | null> =>
    invoke(Command.chooseSqlDestination, { name }) as Promise<string | null>,
  recentSqlFiles: (): Promise<RecentSqlFile[]> => invoke(Command.recentSqlFiles) as Promise<RecentSqlFile[]>,
  rememberSqlFile: (path: string): Promise<void> => invoke(Command.rememberSqlFile, { path }) as Promise<void>,
  pinRecentSqlFile: (path: string, pinned: boolean): Promise<RecentSqlFile[]> =>
    invoke(Command.pinRecentSqlFile, { path, pinned }) as Promise<RecentSqlFile[]>,
  /** Keeps the pinned files. */
  clearRecentSqlFiles: (): Promise<RecentSqlFile[]> => invoke(Command.clearRecentSqlFiles) as Promise<RecentSqlFile[]>,
  scriptFolders: (): Promise<string[]> => invoke(Command.scriptFolders) as Promise<string[]>,
  /** Opens the native folder picker. */
  addScriptFolder: (): Promise<string[]> => invoke(Command.addScriptFolder) as Promise<string[]>,
  removeScriptFolder: (path: string): Promise<string[]> =>
    invoke(Command.removeScriptFolder, { path }) as Promise<string[]>,
  listScripts: (path: string): Promise<ScriptEntry[]> =>
    invoke(Command.listScripts, { path }) as Promise<ScriptEntry[]>,
  indexScripts: (): Promise<string[]> => invoke(Command.indexScripts) as Promise<string[]>,
  createScript: (path: string, name: string): Promise<string> =>
    invoke(Command.createScript, { path, name }) as Promise<string>,
  renameScript: (path: string, name: string): Promise<string> =>
    invoke(Command.renameScript, { path, name }) as Promise<string>,
  deleteScript: (path: string): Promise<void> => invoke(Command.deleteScript, { path }) as Promise<void>,
  revealScript: (path: string): Promise<void> => invoke(Command.revealScript, { path }) as Promise<void>,
  statSqlFile: (path: string): Promise<SqlFileInfo> => invoke(Command.statSqlFile, { path }) as Promise<SqlFileInfo>,
  readSqlFile: (path: string): Promise<SqlDocument> => invoke(Command.readSqlFile, { path }) as Promise<SqlDocument>,
  writeSqlFile: (
    path: string,
    text: string,
    format: SqlFormat,
    expectedMtimeMs?: number,
    force = false
  ): Promise<SqlFileInfo> =>
    invoke(Command.writeSqlFile, {
      path,
      text,
      encoding: format.encoding,
      eol: format.eol,
      expectedMtimeMs,
      force
    }) as Promise<SqlFileInfo>,
  setWindowToolbar: (visible: boolean): Promise<void> => invoke(Command.setWindowToolbar, { visible }) as Promise<void>
};
