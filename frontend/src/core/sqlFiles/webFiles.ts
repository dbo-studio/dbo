import type { SqlDocument, SqlFileInfo, SqlFormat } from '@/core/tauri/types';
import { getActiveUserId } from '@/core/storage/userScope';
import { tools } from '@/core/utils/tools';
import { type IDBPDatabase, openDB } from 'idb';
import { sqlFileName } from './binding';
import { decodeSql, encodeSql, eolOf } from './encoding';

/** The File System Access parts that TypeScript's DOM library does not declare. */
type Handle = FileSystemFileHandle & {
  queryPermission: (options: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission: (options: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
};
type Pickers = {
  showOpenFilePicker?: (options: object) => Promise<Handle[]>;
  showSaveFilePicker?: (options: object) => Promise<Handle>;
};

const MAX_BYTES = 64 * 1024 * 1024;
const DOWNLOAD = 'download:';
const PICKER_TYPES = [{ description: 'SQL', accept: { 'application/sql': ['.sql'] } }];
const pickers = (): Pickers => window as unknown as Pickers;

// Browsers hide real paths, so a file gets a made-up one that ends in its name.
const newPath = (scheme: string, name: string): string => `${scheme}/${tools.uuid()}/${name}`;

/** Without the File System Access API there is no link to the file: saving downloads a copy. */
export const isDownloadPath = (path: string): boolean => path.startsWith(DOWNLOAD);
export const isWebPath = (path: string): boolean => path.startsWith('web:') || isDownloadPath(path);

// The desktop commands reject with these plain codes; callers compare against them.
const fail = (code: string): never => {
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw code;
};

const picked = new Map<string, File>();

const withHandles = async <T>(work: (db: IDBPDatabase) => Promise<T>): Promise<T> => {
  const user = getActiveUserId();
  const db = await openDB(user ? `sql-files:${user}` : 'sql-files', 1, {
    upgrade: (store) => void store.createObjectStore('handles')
  });
  try {
    return await work(db);
  } finally {
    db.close();
  }
};

/** Stores the handle, or finds the path it already has so the same file is never open twice. */
const register = (handle: Handle): Promise<string> =>
  withHandles(async (db) => {
    for (const key of (await db.getAllKeys('handles')) as string[]) {
      const known = (await db.get('handles', key)) as Handle;
      if (await known.isSameEntry(handle)) return key;
    }
    const path = newPath('web:', handle.name);
    await db.put('handles', handle, path);
    return path;
  });

const handleAt = async (path: string): Promise<Handle> =>
  ((await withHandles((db) => db.get('handles', path))) as Handle | undefined) ?? fail('InvalidPath');

const fileOf = async (handle: Handle): Promise<File> => {
  try {
    return await handle.getFile();
  } catch (error) {
    return fail(error instanceof DOMException && error.name === 'NotFoundError' ? 'NotFound' : 'Io');
  }
};

const isAbort = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

const pickWithInput = (): Promise<File[]> =>
  new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.sql';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });

const info = (path: string, mtimeMs: number): SqlFileInfo => ({ path, mtimeMs, readOnly: false });

/** The desktop's SQL file commands, for the browser. */
export const webSqlFiles = {
  chooseSqlFiles: async (): Promise<string[]> => {
    const open = pickers().showOpenFilePicker;
    if (!open) {
      return (await pickWithInput()).map((file) => {
        const path = newPath(DOWNLOAD, file.name);
        picked.set(path, file);
        return path;
      });
    }
    try {
      const paths: string[] = [];
      for (const handle of await open({ multiple: true, types: PICKER_TYPES })) paths.push(await register(handle));
      return paths;
    } catch (error) {
      if (isAbort(error)) return [];
      throw error;
    }
  },

  chooseSqlDestination: async (name: string): Promise<string | null> => {
    const save = pickers().showSaveFilePicker;
    if (!save) return newPath(DOWNLOAD, name);
    try {
      return await register(await save({ suggestedName: name, types: PICKER_TYPES }));
    } catch (error) {
      if (isAbort(error)) return null;
      throw error;
    }
  },

  statSqlFile: async (path: string): Promise<SqlFileInfo> => {
    if (isDownloadPath(path)) return fail('NotFound');
    const handle = await handleAt(path);
    // After a restart the browser wants a click before it allows reading again; a background check must not ask.
    if ((await handle.queryPermission({ mode: 'read' })) !== 'granted') return fail('NoPermission');
    return info(path, (await fileOf(handle)).lastModified);
  },

  readSqlFile: async (path: string): Promise<SqlDocument> => {
    let file = picked.get(path);
    if (!file) {
      if (isDownloadPath(path)) return fail('NotFound');
      const handle = await handleAt(path);
      if ((await handle.requestPermission({ mode: 'read' })) !== 'granted') return fail('NoPermission');
      file = await fileOf(handle);
    }
    picked.delete(path);
    if (file.size > MAX_BYTES) return fail('TooLarge');
    const decoded = decodeSql(new Uint8Array(await file.arrayBuffer()));
    return { ...info(path, file.lastModified), ...decoded, eol: eolOf(decoded.text) };
  },

  writeSqlFile: async (
    path: string,
    text: string,
    format: SqlFormat,
    expectedMtimeMs?: number,
    force = false
  ): Promise<SqlFileInfo> => {
    if (format.encoding === 'other') return fail('NotUtf8');
    const bytes = encodeSql(text, format);
    if (bytes.length > MAX_BYTES) return fail('TooLarge');
    if (isDownloadPath(path)) {
      tools.fileDownload(new Blob([bytes], { type: 'application/sql' }), sqlFileName(path));
      return info(path, Date.now());
    }
    const handle = await handleAt(path);
    if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') return fail('ReadOnly');
    if (!force && (await fileOf(handle)).lastModified !== expectedMtimeMs) return fail('Changed');
    try {
      // The browser writes to a swap file and replaces the original on close.
      const stream = await handle.createWritable();
      await stream.write(bytes);
      await stream.close();
    } catch (error) {
      return fail(error instanceof DOMException && error.name === 'NotFoundError' ? 'NotFound' : 'Io');
    }
    return info(path, (await fileOf(handle)).lastModified);
  },

  rememberSqlFile: (): Promise<void> => Promise.resolve()
};
