import api from '@/api';
import type { TableStructure } from '@/types';
import type { EditorMetadata } from './editorMetadata';
import type { SqlTableRef } from './sqlContext';

type TableName = Pick<SqlTableRef, 'name' | 'schema'>;
type TableAddress = { database?: string; schema?: string; table: string };

export const same = (a: string | undefined, b: string | undefined): boolean => a?.toLowerCase() === b?.toLowerCase();

/** The table a name in the query stands for; undefined for a half-typed or unknown one. */
function addressOf({ catalog, database, schema }: EditorMetadata, ref: TableName): TableAddress | undefined {
  const isListed = !ref.schema || same(ref.schema, schema) || (!schema && same(ref.schema, database));
  if (isListed) {
    const table = [...catalog.tables, ...catalog.views].find((name) => same(name, ref.name));
    return table === undefined ? undefined : { database, schema, table };
  }
  const otherSchema = catalog.schemas.find((name) => same(name, ref.schema));
  if (otherSchema) return { database, schema: otherSchema, table: ref.name };
  const otherDatabase = catalog.databases.find((name) => same(name, ref.schema));
  return otherDatabase ? { database: otherDatabase, table: ref.name } : undefined;
}

// Under the catalog's key, so whatever refreshes the catalog refreshes these too.
const keyOf = (connectionId: number | undefined, { database, schema, table }: TableAddress): unknown[] => [
  'autocomplete',
  connectionId,
  database,
  schema,
  'structure',
  table
];

/** What was already read about a table, without asking the server. */
export function knownStructure(metadata: EditorMetadata, ref: TableName): TableStructure | undefined {
  const address = addressOf(metadata, ref);
  return address && metadata.queryClient?.getQueryData<TableStructure>(keyOf(metadata.connectionId, address));
}

/** Reads a table once; later calls answer from memory until the catalog is refreshed. */
export async function loadStructure(metadata: EditorMetadata, ref: TableName): Promise<TableStructure | undefined> {
  const { connectionId, queryClient } = metadata;
  const address = addressOf(metadata, ref);
  if (!address || !queryClient || connectionId === undefined) return undefined;

  const state = queryClient.getQueryState(keyOf(connectionId, address));
  if (state?.status === 'error' && !state.isInvalidated && state.fetchStatus === 'idle') return undefined;

  try {
    return await queryClient.fetchQuery({
      queryKey: keyOf(connectionId, address),
      queryFn: () => api.query.tableStructure({ connectionId, ...address }),
      staleTime: Infinity,
      gcTime: 60 * 60 * 1000,
      retry: false
    });
  } catch {
    return undefined;
  }
}

/** Whether `loadStructure` still has something to bring. */
export function isStructurePending(metadata: EditorMetadata, ref: TableName): boolean {
  const address = addressOf(metadata, ref);
  if (!address || !metadata.queryClient || metadata.connectionId === undefined) return false;
  const state = metadata.queryClient.getQueryState(keyOf(metadata.connectionId, address));
  return !state || state.status === 'pending';
}
