import type { SqlFormat } from '@/core/tauri/types';

type Decoded = Pick<SqlFormat, 'encoding' | 'detected'> & { text: string };

const startsWith = (bytes: Uint8Array, mark: number[]): boolean => mark.every((byte, i) => bytes[i] === byte);

const decodeAs = (bytes: Uint8Array, label: string): string | undefined => {
  try {
    return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

/** UTF-16 saved without a mark is valid UTF-8 full of NULs: Latin text has one in every other byte. */
const utf16WithoutMark = (bytes: Uint8Array): string | undefined => {
  const sample = bytes.subarray(0, 4096);
  const nuls = [0, 0];
  sample.forEach((byte, i) => byte === 0 && nuls[i % 2]++);
  const many = sample.length / 5;
  if (nuls[1] > many && nuls[0] <= many) return 'utf-16le';
  if (nuls[0] > many && nuls[1] <= many) return 'utf-16be';
  return undefined;
};

/** The browser's half of `decode` in desktop/src/sql_files.rs. */
export const decodeSql = (bytes: Uint8Array): Decoded => {
  const marks = [
    ['utf-8-bom', 'utf-8', [0xef, 0xbb, 0xbf]],
    ['utf-16le', 'utf-16le', [0xff, 0xfe]],
    ['utf-16be', 'utf-16be', [0xfe, 0xff]]
  ] as const;
  for (const [encoding, label, mark] of marks) {
    if (!startsWith(bytes, [...mark])) continue;
    const text = decodeAs(bytes.subarray(mark.length), label);
    if (text !== undefined) return { text, encoding };
  }

  const wide = utf16WithoutMark(bytes);
  const text = wide ? undefined : decodeAs(bytes, 'utf-8');
  if (text !== undefined) return { text, encoding: 'utf-8' };

  // shortcut: browsers cannot detect legacy encodings, bundle a detector if people ask for more than Western European.
  const detected = wide ?? 'windows-1252';
  return { text: new TextDecoder(detected).decode(bytes), encoding: 'other', detected };
};

export const eolOf = (text: string): SqlFormat['eol'] =>
  text.includes('\r\n') ? 'CRLF' : text.includes('\r') ? 'CR' : 'LF';

const EOL_CHARS = { LF: '\n', CRLF: '\r\n', CR: '\r' } as const;

export const withEol = (text: string, eol: SqlFormat['eol']): string => text.replace(/\r\n?|\n/g, EOL_CHARS[eol]);

export const encodeSql = (text: string, format: SqlFormat): Uint8Array<ArrayBuffer> => {
  const body = withEol(text, format.eol);
  if (format.encoding === 'utf-8') return new TextEncoder().encode(body);
  if (format.encoding === 'utf-8-bom') return new TextEncoder().encode('\ufeff' + body);

  const wide = '\ufeff' + body;
  const view = new DataView(new ArrayBuffer(wide.length * 2));
  for (let i = 0; i < wide.length; i++) view.setUint16(i * 2, wide.charCodeAt(i), format.encoding === 'utf-16le');
  return new Uint8Array(view.buffer);
};
