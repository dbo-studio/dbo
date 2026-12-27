import { invoke } from './helpers';
import { Command, type SqlFormat, type SqlFileInfo, type SqlDocument } from './types';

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
  recentSqlFiles: (): Promise<string[]> => invoke(Command.recentSqlFiles) as Promise<string[]>,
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
