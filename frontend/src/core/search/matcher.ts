// Pure: runs in the search worker, on the main thread for loaded columns, and in the e2e specs.
import { searchWeights as w } from './searchWeights';

export type IndexInput = {
  /** The type of each kind, such as "table". */
  kinds: string[];
  /** The id prefix of each kind. */
  ids: string[];
  paths: string[][];
  /** [name, kind, path, id?] */
  items: (string | number)[][];
};

// shortcut: names stay ordinary strings instead of one arena; revisit if 200k objects outgrow 50 MB.
export type SearchIndex = {
  input: IndexInput;
  lower: string[];
  masks: Uint32Array;
  paths: string[][];
  pathMasks: Uint32Array;
};

export type IndexQuery = { terms: string[]; types?: string[] };

/** One bit per letter and one for digits: a cheap "could this match at all". */
function mask(text: string): number {
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 97 && code <= 122) bits |= 1 << (code - 97);
    else if (code >= 48 && code <= 57) bits |= 1 << 26;
  }
  return bits;
}

export function buildIndex(input: IndexInput): SearchIndex {
  const lower = input.items.map((item) => String(item[0]).toLowerCase());
  const masks = new Uint32Array(lower.length);
  for (let i = 0; i < lower.length; i++) masks[i] = mask(lower[i]);
  const paths = input.paths.map((path) => path.map((part) => part.toLowerCase()));

  return { input, lower, masks, paths, pathMasks: Uint32Array.from(paths, (path) => mask(path.join(' '))) };
}

const isWordStart = (name: string, i: number): boolean =>
  i === 0 ||
  '_-. '.includes(name[i - 1]) ||
  (name[i] !== name[i].toLowerCase() && name[i - 1] === name[i - 1].toLowerCase());

/** How well one lower-case term matches a name; 0 is no match. `lower` is `name` in lower case. */
export function scoreName(term: string, name: string, lower: string): number {
  if (lower === term) return w.exact;
  const at = lower.indexOf(term);
  if (at === 0) return w.prefix;
  if (at > 0) return isWordStart(name, at) ? w.wordStart : w.substring;

  // The latest place each letter may sit so that the rest still fits.
  const latest = new Array<number>(term.length);
  for (let k = term.length - 1, from = lower.length - 1; k >= 0; k--, from--) {
    from = from < 0 ? -1 : lower.lastIndexOf(term[k], from);
    if (from < 0) return 0;
    latest[k] = from;
  }

  let score = w.fuzzy;
  for (let k = 0, previous = -1; k < term.length; k++) {
    let found = lower.indexOf(term[k], previous + 1);
    if (found !== previous + 1) {
      for (let i = found; i >= 0 && i <= latest[k]; i = lower.indexOf(term[k], i + 1)) {
        if (isWordStart(name, i)) {
          found = i;
          break;
        }
      }
    }
    if (k > 0 && found === previous + 1) score += w.fuzzyAdjacent;
    else if (isWordStart(name, found)) score += w.fuzzyWordStart;
    previous = found;
  }

  return Math.min(score, w.fuzzyMax);
}

/** `a.b` must follow the path in order. */
function inPath(parts: string[], path: string[]): boolean {
  let from = 0;
  return parts.every((part) => {
    while (from < path.length && !path[from].includes(part)) from++;
    return from++ < path.length;
  });
}

/** The best `limit` items, and how many matched. */
export function queryIndex(
  index: SearchIndex,
  { terms, types }: IndexQuery,
  limit: number,
  boosts: Record<string, number> = {}
): { hits: number[]; total: number } {
  const { input, lower, masks, paths, pathMasks } = index;
  const split = terms.map((term) => {
    const parts = term.split('.').filter(Boolean);
    return { name: parts.pop() ?? '', parents: parts };
  });
  const termMasks = terms.map(mask);
  const allowed = input.kinds.map((type) => !types || types.includes(type.toLowerCase()));
  const best: { i: number; score: number }[] = [];
  let total = 0;

  next: for (let i = 0; i < lower.length; i++) {
    const item = input.items[i];
    const kind = item[1] as number;
    if (!allowed[kind]) continue;

    const pathIndex = item[2] as number;
    const name = item[0] as string;
    let score = 0;
    let named = terms.length === 0;

    for (let t = 0; t < split.length; t++) {
      if ((termMasks[t] & (masks[i] | pathMasks[pathIndex])) !== termMasks[t]) continue next;
      const { name: term, parents } = split[t];
      if (parents.length && !inPath(parents, paths[pathIndex])) continue next;
      const s = term ? scoreName(term, name, lower[i]) : 1;
      if (s) {
        score += s;
        named = true;
      } else if (!paths[pathIndex].some((part) => part.includes(term))) continue next;
    }
    // A term may name the schema, but not every term.
    if (!named) continue;

    total++;
    score += (w.kind[input.kinds[kind]] ?? 0) - Math.min(name.length, 100) * w.length;
    const opened = boosts[(item[3] as string | undefined) ?? `${input.ids[kind]}${name}`];
    if (opened) score += Math.min(opened * w.recent, w.recentMax);

    if (best.length === limit && score <= best[limit - 1].score) continue;
    let at = best.length;
    while (at > 0 && best[at - 1].score < score) at--;
    best.splice(at, 0, { i, score });
    if (best.length > limit) best.pop();
  }

  return { hits: best.map((hit) => hit.i), total };
}
