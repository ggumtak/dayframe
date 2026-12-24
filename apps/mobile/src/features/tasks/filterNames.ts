import type { SavedFilter } from '../../../../../packages/shared/savedFilters.ts';
import { foldText, normalizeExactName, SEARCH_TOKEN_RE, unquoteStructuredTerm } from '../../lib/search.ts';

export interface Named { id: string; name: string }
/** Old name → new name. */
export interface Renames { lists: ReadonlyMap<string, string>; tags: ReadonlyMap<string, string> }

/**
 * What got a new name between two readings of the same lists or tags. A name that something has now is left out: a filter
 * that uses it finds that, and another device may have changed the filter already.
 */
export function renamed(before: readonly Named[] | undefined, now: readonly Named[] | undefined): Map<string, string> {
  const renames = new Map<string, string>();
  if (!before || !now || before === now) return renames;
  const names = new Map(before.map(item => [item.id, item.name]));
  const taken = new Set(now.map(item => normalizeExactName(item.name)));
  for (const { id, name } of now) {
    const old = names.get(id);
    if (old !== undefined && old !== name && !taken.has(normalizeExactName(old))) renames.set(old, name);
  }
  return renames;
}

/** As the search reads it back: in quotes with a space inside. A name with a quote of its own is found without spaces. */
const asTerm = (name: string) => (name.includes('"') ? name.replace(/^[\s"]+|\s+/g, '') : /\s/.test(name) ? `"${name}"` : name);

function newTerm(term: string, renames: ReadonlyMap<string, string>): string | undefined {
  for (const [old, name] of renames) {
    // Typed without its spaces, a name is found all the same.
    if (normalizeExactName(old) === normalizeExactName(term) || foldText(old) === foldText(term)) return name;
  }
  return undefined;
}

function renameInQuery(query: string, { lists, tags }: Renames): string {
  return query.replace(SEARCH_TOKEN_RE, (token) => {
    const [, sign, mark, rest] = /^(-?)([#@])(.+)$/s.exec(token) ?? [];
    if (!rest) return token;
    const name = newTerm(unquoteStructuredTerm(rest), mark === '#' ? lists : tags);
    return name === undefined ? token : sign + mark + asTerm(name.trim());
  });
}

/** The same list when nothing in it changes. */
export function renameInFilters(filters: SavedFilter[], renames: Renames): SavedFilter[] {
  let changed = false;
  const next = filters.map((filter) => {
    const query = renameInQuery(filter.query, renames);
    if (query === filter.query) return filter;
    changed = true;
    return { ...filter, query };
  });
  return changed ? next : filters;
}
