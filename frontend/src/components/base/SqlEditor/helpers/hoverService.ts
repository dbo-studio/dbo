import type * as Monaco from 'monaco-editor';
import { getConditionColumns } from '../../InlineSqlEditor/helpers/conditionContext';
import { findCte } from './completionService';
import { getEditorMetadata } from './editorMetadata';
import { markerRange } from './markerRange';
import { parseSqlContext, type SqlQuery, type SqlTableRef } from './sqlContext';
import { identifierName, tokenizeSql } from './sqlTokenizer';
import { columnDetails, tableDetails } from './structureText';
import { loadStructure, same } from './tableStructures';

/** Tells what the table or column under the pointer is. */
export async function hoverService(
  model: Monaco.editor.ITextModel,
  position: Monaco.Position
): Promise<Monaco.languages.Hover | null> {
  if (getConditionColumns(model)) return null;

  const metadata = getEditorMetadata(model);
  const { connectionType } = metadata;
  const text = model.getValue();
  const offset = model.getOffsetAt(position);
  const tokens = tokenizeSql(text, connectionType).filter(({ kind }) => kind !== 'comment');
  const index = tokens.findIndex(({ start, end }) => start <= offset && offset < end);
  const token = tokens[index];
  if (token?.kind !== 'word' && token?.kind !== 'quoted') return null;

  const context = parseSqlContext(text, token.end, connectionType, false);
  if (!context) return null;

  const name = identifierName(token);
  const isQualified = tokens[index - 1]?.text === '.';
  const qualifier = isQualified && tokens[index - 2] ? identifierName(tokens[index - 2]) : undefined;
  const isQualifier = tokens[index + 1]?.text === '.';
  // `AS total` names something new.
  if (tokens[index - 1]?.text.toUpperCase() === 'AS' && !inScope(context.query).some((ref) => same(ref.alias, name))) {
    return null;
  }

  const tables = inScope(context.query).filter(
    (ref) => !ref.query && (ref.schema || !findCte(context.query, ref.name))
  );
  const show = (contents: Array<Monaco.IMarkdownString | null>): Monaco.languages.Hover | null => {
    const found = contents.filter((content) => content !== null);
    return found.length > 0 ? { contents: found, range: markerRange(model, token.start, token.end) } : null;
  };
  const describe = async (ref: SqlTableRef): Promise<Monaco.IMarkdownString | null> => {
    const structure = await loadStructure(metadata, ref);
    return structure ? tableDetails(structure, ref.name) : null;
  };

  // The place a table is written, then its alias or name used elsewhere.
  const written = tables.find(
    (ref) => (isQualified ? same(ref.schema, qualifier) : !ref.schema) && same(ref.name, name)
  );
  const isColumnPlace = context.expects === 'value';
  if (written && (!isColumnPlace || isQualifier)) return show([await describe(written)]);
  const aliased = isQualified ? undefined : tables.find((ref) => same(ref.alias, name));
  if (aliased && (!isColumnPlace || isQualifier)) return show([await describe(aliased)]);

  // `name (` is a function call.
  if (isQualifier || tokens[index + 1]?.text === '(') return null;
  const owners = isQualified ? tables.filter((ref) => same(ref.alias ?? ref.name, qualifier)) : tables;
  const columns = await Promise.all(
    owners.map(async (ref) => {
      const structure = await loadStructure(metadata, ref);
      return structure ? columnDetails(structure, ref.name, name) : null;
    })
  );
  return show(columns);
}

function inScope(query: SqlQuery): SqlTableRef[] {
  const tables: SqlTableRef[] = [];
  for (let scope: SqlQuery | undefined = query; scope; scope = scope.parent) tables.push(...scope.tables);
  return tables;
}
