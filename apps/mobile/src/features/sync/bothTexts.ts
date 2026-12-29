import {
  addMistakeEntry, MAX_COMMITMENT_CHARS, MAX_FIX_PLAN_CHARS, MAX_MISTAKE_RAW_CHARS, type MistakeEntry, type MistakeStoreState,
} from '../../../../../packages/shared/diary.ts';
import { MAX_INSIGHT_CHARS } from '../../../../../packages/shared/insights.ts';
import { mergeNotes } from '../tasks/noteMerge.ts';

// Texts changed on two devices since they last agreed. Both stay in the field, as with a to-do's note. Where they don't fit
// together the synced one stays, and this device's gets an entry of its own: an older app would cut a longer text.

type Row = { [key: string]: unknown };
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
/** A cleared text may be gone from its row. Undefined: something else is stored here, and it stays as it was merged. */
const textOf = (value: unknown) => value === undefined || value === null ? '' : typeof value === 'string' ? value : undefined;

/** Without empty lines around it. The lines themselves stay to the letter, or the next merge takes one for another. */
const bare = (text: string) => text.replace(/^(?:[^\S\n]*\n)+/, '').replace(/\n\s*$/, '');

/** Without a base both texts are new, and all their lines stay: a line removed on one side comes back, but none is lost. */
function bothTexts(base: string, mine: string, theirs: string): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const text = bare(mergeNotes(base, mine, theirs));
  // Each side removed the lines the other kept. An empty text would take its entry with it.
  return text.trim() || !mine.trim() || !theirs.trim() ? text : bare(mergeNotes('', mine, theirs));
}

/** The text of one field, and this device's own where both don't fit. Nothing when the field needs no look. */
function fieldText(base: Row | undefined, mine: Row, theirs: Row, field: string, limit = Infinity): { text: string; over?: string } | undefined {
  const own = textOf(mine[field]), other = textOf(theirs[field]);
  if (own === undefined || other === undefined || own === other) return undefined;
  const text = bothTexts(textOf(base?.[field]) ?? '', own, other);
  return text.length > limit && text !== own && text !== other ? { text: other, over: own } : { text };
}

const QUOTE_JOIN = ' / ';
/** 응원 문구 is one line, so what two devices wrote stands beside each other. */
export function mergeQuotes(base: string, mine: string, theirs: string): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const [from, here, there] = [base, mine, theirs].map(text => text.split(QUOTE_JOIN).join('\n'));
  return bothTexts(from, here, there).split('\n').map(part => part.trim()).filter(Boolean).join(QUOTE_JOIN);
}

// Not the AI's id for a part it split off, which ends in ~ and a number.
const OWN = '~t';
/** The same text always gets the same id, so a merge made again adds nothing. `taken`: an entry there now holds another text. */
function ownId(id: string, text: string, taken: (id: string) => boolean): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  let own: string;
  do own = id + OWN + (hash++ >>> 0).toString(36);
  while (taken(own));
  return own;
}

/** Whether the entry `own` was made for a text that did not fit into the entry or week `id`. */
export const isOwnId = (own: string, id: string) => own.startsWith(id + OWN) && !own.includes('~', id.length + OWN.length);

/** Rows by id. Null where two share one: which text belongs to which is not known. A row without an id is in no pair. */
function rowsOf(list: unknown): Map<string, Row | null> {
  const rows = new Map<string, Row | null>();
  for (const row of Array.isArray(list) ? list : []) {
    if (isRow(row) && typeof row.id === 'string') rows.set(row.id, rows.has(row.id) ? null : row);
  }
  return rows;
}

interface Lists {
  /** Each text field and its limit. */
  limits: Record<string, number>;
  /** An entry of its own for this device's texts that did not fit. */
  split: (row: Row, texts: Record<string, string>) => Row;
  /** After both sides changed a field. */
  joined?: (row: Row, field: string) => Row;
}

/** `merged` with the texts of the rows both sides hold put together. Itself when there is nothing to put together. */
function keepRows(base: unknown, mine: unknown, theirs: unknown, merged: unknown, { limits, split, joined }: Lists): unknown {
  if (!Array.isArray(merged) || !Array.isArray(mine) || !Array.isArray(theirs)) return merged;
  const before = rowsOf(base), here = rowsOf(mine), there = rowsOf(theirs);
  const added: Row[] = [];
  let changed = false;
  const rows = merged.map((row: unknown) => {
    if (!isRow(row) || typeof row.id !== 'string') return row;
    const a = here.get(row.id), b = there.get(row.id), prior = before.get(row.id);
    if (!a || !b || prior === null) return row;
    let next = row;
    const over: Record<string, string> = {};
    for (const [field, limit] of Object.entries(limits)) {
      const found = fieldText(prior, a, b, field, limit);
      if (!found) continue;
      const { text, over: own } = found;
      if (own !== undefined) over[field] = own;
      if (text !== (next[field] ?? '')) next = { ...next, [field]: text };
      if (joined && (own !== undefined || (text !== a[field] && text !== b[field]))) next = joined(next, field);
    }
    if (Object.keys(over).length) {
      const holds = (other: Row | null | undefined) => !!other && Object.entries(over).every(([field, text]) => other[field] === text);
      const id = ownId(row.id, Object.values(over).join('\n'), own =>
        [here, there].some(rows => rows.has(own) && !holds(rows.get(own))));
      if (!here.has(id) && !there.has(id)) added.push({ ...split(next, over), id });
    }
    changed ||= next !== row;
    return next;
  });
  return changed || added.length ? [...rows, ...added] : merged;
}

const insights: Lists = { limits: { text: MAX_INSIGHT_CHARS, moment: MAX_INSIGHT_CHARS, meaning: MAX_INSIGHT_CHARS }, split: (row, texts) => ({ ...row, ...texts }) };
// A note goes to the to-do made from the template, and the server takes 10,000 letters there.
const templates: Lists = { limits: { notes: 10_000 }, split: insights.split };

/** Organized again: what the AI made of one side's text is not about this one. */
function unorganized(row: Row): Row {
  const { aiRawPart: _, ...rest } = row;
  return { ...rest, aiStatus: 'pending' };
}
const mistakes: Lists = {
  limits: { rawText: MAX_MISTAKE_RAW_CHARS, fixPlan: MAX_FIX_PLAN_CHARS },
  split: (row, texts) => {
    const { taskId: _, ...own }: Row = { ...row, fixPlan: '', ...texts };
    return texts.rawText === undefined ? own : { ...unorganized(own), aiSummary: null, aiCategory: null, aiOrder: null,
      aiRepeated: false, aiRepeatNote: null, aiOrganizedAt: null, reviewed: false };
  },
  joined: (row, field) => field === 'rawText' ? unorganized(row) : row,
};

/** 실수노트: each entry's text and 개선 방법, and the promise of each week. */
export function keepMistakeTexts(base: unknown, mine: MistakeStoreState, theirs: MistakeStoreState, merged: MistakeStoreState): MistakeStoreState {
  const prior: Row = isRow(base) ? base : {}, weeks: Row = isRow(prior.reviews) ? prior.reviews : {};
  let state = merged;
  const entries = keepRows(prior.entries, mine.entries, theirs.entries, merged.entries, mistakes) as MistakeEntry[];
  if (entries !== merged.entries) state = { ...state, entries };
  for (const [week, review] of Object.entries(merged.reviews ?? {})) {
    const a: unknown = mine.reviews?.[week], b: unknown = theirs.reviews?.[week], before = weeks[week];
    if (!isRow(a) || !isRow(b)) continue;
    const found = fieldText(isRow(before) ? before : undefined, a, b, 'weeklyCommitment', MAX_COMMITMENT_CHARS);
    if (!found) continue;
    const { text, over } = found;
    if (over !== undefined) {
      // As it was stored: a damaged row may be nothing at all.
      const rows = (state.entries as unknown[]).filter(isRow);
      const id = ownId(week, over, own => rows.some(row => row.id === own && row.rawText !== over.trim()));
      if (!rows.some(row => row.id === id)) {
        const next = addMistakeEntry(state, { id, date: week, rawText: over, nowIso: review.updatedAt });
        // Not a date: no entry can hold it, so this device's text stays where it is.
        if (next === state) continue;
        state = next;
      }
    }
    if (text !== review.weeklyCommitment) state = { ...state, reviews: { ...state.reviews, [week]: { ...review, weeklyCommitment: text } } };
  }
  return state;
}

function keepQuotes(base: unknown, mine: Row, theirs: Row, merged: Row): Row {
  let habits = merged;
  for (const [id, meta] of Object.entries(merged)) {
    const a = mine[id], b = theirs[id], before = isRow(base) ? base[id] : undefined;
    if (!isRow(a) || !isRow(b) || !isRow(meta)) continue;
    const own = textOf(a.quote), other = textOf(b.quote);
    if (own === undefined || other === undefined || own === other) continue;
    const quote = mergeQuotes((isRow(before) ? textOf(before.quote) : '') ?? '', own, other);
    if (quote === (meta.quote ?? '')) continue;
    const { quote: _, ...rest } = meta;
    habits = { ...habits, [id]: quote ? { ...rest, quote } : rest };
  }
  return habits;
}

/** After the ordinary merge of a record both sides changed. Everything but the four kinds of text stays as it was merged. */
export function keepBothTexts<T>(key: string, base: unknown, mine: T, theirs: T, merged: T): T {
  if (key === 'dayframe-insights-v1') return keepRows(base, mine, theirs, merged, insights) as T;
  if (key === 'dayframe-checklist-templates') return keepRows(base, mine, theirs, merged, templates) as T;
  if (!isRow(mine) || !isRow(theirs) || !isRow(merged)) return merged;
  if (key === 'dayframe-habit-meta-v1') return keepQuotes(base, mine, theirs, merged) as T;
  if (key === 'dayframe-mistake-notes-v1' && Array.isArray(merged.entries)) return keepMistakeTexts(base, mine as never, theirs as never, merged as never) as T;
  return merged;
}
