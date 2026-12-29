// Pure: imported by the e2e specs too.
export type ParsedQuery = {
  mode: 'all' | 'actions' | 'queries';
  /** Words that must all match, lower case. */
  terms: string[];
  /** From `kind:table`. */
  kind?: string;
  /** From `@name`: search that connection. */
  connection?: string;
};

export function parseQuery(input: string): ParsedQuery {
  let text = input.trim().toLowerCase();
  const mode = text.startsWith('>') ? 'actions' : text.startsWith('#') ? 'queries' : 'all';
  if (mode !== 'all') text = text.slice(1);

  const parsed: ParsedQuery = { mode, terms: [] };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (word.startsWith('kind:')) parsed.kind = word.slice(5) || undefined;
    else if (word.startsWith('@')) parsed.connection = word.slice(1) || undefined;
    else parsed.terms.push(word);
  }

  return parsed;
}
