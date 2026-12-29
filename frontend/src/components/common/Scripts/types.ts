import type { MouseEvent } from 'react';

/** A folder the user added, a folder below it, or a .sql file. */
export type ScriptItem = { kind: 'root' | 'folder' | 'file'; path: string; name: string };

export type ScriptFolderProps = {
  folder: ScriptItem;
  depth: number;
  onMenu: (event: MouseEvent, item: ScriptItem) => void;
};

export type ScriptNameTarget = { mode: 'create' | 'rename'; item: ScriptItem };
