import { commands } from '@/core/tauri/commands';
import { tools } from '@/core/utils/tools';
import { webSqlFiles } from './webFiles';

/** SQL file access: native commands on the desktop, the File System Access API or downloads in a browser. */
export const sqlIo = async (): Promise<Pick<typeof commands, keyof typeof webSqlFiles>> =>
  (await tools.isTauri()) ? commands : webSqlFiles;
