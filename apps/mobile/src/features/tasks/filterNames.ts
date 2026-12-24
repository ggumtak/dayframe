import type { SavedFilter } from '../../../../../packages/shared/savedFilters.ts';
import { foldText, normalizeExactName, SEARCH_TOKEN_RE, unquoteStructuredTerm } from '../../lib/search.ts';

export interface Named { id: string; name: string }
export interface Rename { id: string; from: string; to: string }
/** `taken`: every name there is now. */
export interface Renames { changes: readonly Rename[]; taken: ReadonlySet<string> }

/** What got a new name between two readings of the same lists or tags. */
export function renamesBetween(before: readonly Named[] | undefined, now: readonly Named[] | undefined): Renames {
  const names = new Map(before?.map(item => [item.id, item.name]));
  return {
    changes: !before || !now || before === now ? [] : now.flatMap(({ id, name }) => {
      const from = names.get(id);
      return from !== undefined && from !== name ? [{ id, from, to: name }] : [];
    }),
    taken: new Set(now?.map(item => normalizeExactName(item.name))),
  };
}

/** As the search reads it back: in quotes with a space inside. A name with a quote of its own is found without spaces. */
const asTerm = (name: string) => (name.includes('"') ? name.replace(/^[\s"]+|\s+/g, '') : /\s/.test(name) ? `"${name}"` : name);

function newTerm(term: string, { changes, taken }: Renames): string | undefined {
  // Something has this name now: the filter finds that, and another device may have changed the filter already.
  if (taken.has(normalizeExactName(term))) return undefined;
  const open = changes.filter(({ from }) => !taken.has(normalizeExactName(from)));
  return (open.find(({ from }) => normalizeExactName(from) === normalizeExactName(term))
    // Typed without its spaces, a name is found all the same.
    ?? open.find(({ from }) => foldText(from) === foldText(term)))?.to;
}

function renameInQuery(query: string, lists: Renames, tags: Renames): string {
  return query.replace(SEARCH_TOKEN_RE, (token) => {
    const [, sign, mark, rest] = /^(-?)([#@])(.+)$/s.exec(token) ?? [];
    if (!rest) return token;
    const name = newTerm(unquoteStructuredTerm(rest), mark === '#' ? lists : tags);
    return name === undefined ? token : sign + mark + asTerm(name.trim());
  });
}

/** The same list when nothing in it changes. */
export function renameInFilters(filters: SavedFilter[], lists: Renames, tags: Renames): SavedFilter[] {
  let changed = false;
  const next = filters.map((filter) => {
    const query = renameInQuery(filter.query, lists, tags);
    if (query === filter.query) return filter;
    changed = true;
    return { ...filter, query };
  });
  return changed ? next : filters;
}

/** What a rename wrote into which filters, by the id of the list or tag. */
interface Written { item: Rename; queries: { id: string; from: string; to: string }[] }

/**
 * Follows renames and takes one back when it is refused. A refused name is usually one another list has, so by the names
 * alone the filter would seem to mean that list.
 */
export function filterFollower() {
  let written: Written[] = [];
  return (filters: SavedFilter[], lists: Renames, tags: Renames): SavedFilter[] => {
    const changes = [...lists.changes, ...tags.changes];
    const back = written.filter(({ item }) => changes.some(({ id, from, to }) => id === item.id && from === item.to && to === item.from));
    written = written.filter(entry => !back.includes(entry));
    const undo = new Map(back.flatMap(({ queries }) => queries.map(query => [query.id, query] as const)));
    const restored = undo.size ? filters.map((filter) => {
      const query = undo.get(filter.id);
      return query?.to === filter.query ? { ...filter, query: query.from } : filter;
    }) : filters;
    const next = renameInFilters(restored, lists, tags);
    const queries = next.flatMap((filter, i) => (filter === restored[i] ? [] : [{ id: filter.id, from: restored[i].query, to: filter.query }]));
    if (queries.length) written = [...written, ...changes.map(item => ({ item, queries }))].slice(-20);
    return next;
  };
}
