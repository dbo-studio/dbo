export type ImportFormat = 'sql' | 'json' | 'csv' | 'zip';

export type ImportScope = {
  kind: 'schema' | 'database';
  database: string;
  schema: string;
};

export type ImportModalProps = {
  show: boolean;
  connectionId: number;
  table: string;
  scope?: ImportScope;
  onClose: () => void;
};

export type ImportButtonProps = {
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** File types the picker offers; the SQL import's by default. */
  accept?: string;
};

export type ImportButtonStyledProps = {
  drag?: boolean;
};

export type FileMapRow = {
  file: string;
  table: string;
  create: boolean;
  skip: boolean;
  mapping: Record<string, string>;
  columns: string[];
};
