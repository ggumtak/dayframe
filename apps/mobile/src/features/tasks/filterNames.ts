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

type Mark = '#' | '@';
/** One word a rename changed in a filter: `place` counts the words of the query, so the same word written by the owner stays. */
interface Word { filter: string; place: number; from: string; to: string }
/** What a rename wrote into which filters, by the id of the list or tag. */
export interface Written { mark: Mark; item: Rename; words: Word[] }
export interface Followed { filters: SavedFilter[]; written: Written[] }

function renameOf(term: string, { changes, taken }: Renames): Rename | undefined {
  // Something has this name now: the filter finds that, and another device may have changed the filter already.
  if (taken.has(normalizeExactName(term))) return undefined;
  const open = changes.filter(({ from }) => !taken.has(normalizeExactName(from)));
  return open.find(({ from }) => normalizeExactName(from) === normalizeExactName(term))
    // Typed without its spaces, a name is found all the same.
    ?? open.find(({ from }) => foldText(from) === foldText(term));
}

/** The same list when nothing in it changes. */
function editWords(filters: SavedFilter[], edit: (word: string, place: number, filter: string) => string): SavedFilter[] {
  let changed = false;
  const next = filters.map((filter) => {
    let place = 0;
    const query = filter.query.replace(SEARCH_TOKEN_RE, word => edit(word, place++, filter.id));
    if (query === filter.query) return filter;
    changed = true;
    return { ...filter, query };
  });
  return changed ? next : filters;
}

/** Oldest first; a refusal comes long before this many more renames. */
const KEPT = 20;

/**
 * Follows renames and takes one back when it is refused. A refused name is usually one another list has, so by the names
 * alone the filter would seem to mean that list. `written` is what the earlier calls gave back.
 */
export function followRenames(filters: SavedFilter[], written: Written[], lists: Renames, tags: Renames): Followed {
  const refused = [...lists.changes.flatMap(change => stepsBack(written, '#', change)), ...tags.changes.flatMap(change => stepsBack(written, '@', change))];
  const restored = refused.reduce((now, { words }) => editWords(now, (word, place, filter) =>
    // Words added in front since move it. Then only a word that is there once can be told.
    words.find(old => old.filter === filter && old.to === word && (old.place === place || once(now, filter, word)))?.from ?? word), filters);
  const added = new Map<Rename, Written>();
  const next = editWords(restored, (word, place, filter) => {
    const [, sign, mark, rest] = /^(-?)([#@])(.+)$/s.exec(word) ?? [];
    if (!rest) return word;
    const item = renameOf(unquoteStructuredTerm(rest), mark === '#' ? lists : tags);
    if (!item) return word;
    const to = sign + mark + asTerm(item.to.trim());
    const entry = added.get(item) ?? { mark: mark as Mark, item, words: [] };
    entry.words.push({ filter, place, from: word, to });
    added.set(item, entry);
    return to;
  });
  if (!refused.length && !added.size) return { filters: next, written };
  return { filters: next, written: [...written.filter(entry => !refused.includes(entry)), ...added.values()].slice(-KEPT) };
}

/** The renames `change` takes back, the latest first. Several refused in a row come back as one. */
function stepsBack(written: readonly Written[], mark: Mark, { id, from, to }: Rename): Written[] {
  const steps: Written[] = [];
  let name = from;
  for (const entry of [...written].reverse()) {
    if (entry.mark !== mark || entry.item.id !== id || entry.item.to !== name) continue;
    steps.push(entry);
    name = entry.item.from;
    if (name === to) return steps;
  }
  return [];
}

const once = (filters: SavedFilter[], id: string, word: string) =>
  filters.find(filter => filter.id === id)?.query.match(SEARCH_TOKEN_RE)?.filter(item => item === word).length === 1;

export function parseWritten(raw: string): Written[] {
  const text = (...values: unknown[]) => values.every(value => typeof value === 'string');
  const data: unknown = JSON.parse(raw);
  return (Array.isArray(data) ? data as Written[] : []).filter(entry => (entry?.mark === '#' || entry?.mark === '@')
    && text(entry.item?.id, entry.item?.from, entry.item?.to) && Array.isArray(entry.words)
    && entry.words.every(word => text(word?.filter, word?.from, word?.to) && Number.isInteger(word.place)));
}
