import { equalData } from './dayChanges.ts';
import { type Commitment, type Entry, type Item, type Link, NAME_LIMIT, type Page, type Practice, TEXT_LIMIT, UNIT_LIMIT, validDay,
  validMeasure } from './growth.ts';
import { RecordError } from './personalRecords.ts';

// What an assistant may change in 성장, checked the same way for 에일리 and MCP. Text is kept whole or refused with its limit.

export function wholeText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new RecordError(field + ' needs text.');
  const text = value.trim();
  if (text.length > max) throw new RecordError(`${field} takes up to ${max} characters and this has ${text.length}. Nothing was saved.`);
  if (/[\0\uD800-\uDFFF]/u.test(text)) throw new RecordError(field + ' holds a character that cannot be saved. Nothing was saved.');
  return text;
}

const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** The item with the patch. An undefined value clears a field. The same object comes back when nothing changes. */
function patched<T extends Item>(before: T, patch: Partial<T>, now: number): T {
  const next = clean({ ...before, ...patch });
  return equalData(next, before) ? before : { ...next, updatedAt: Math.max(now, before.updatedAt + 1) };
}

export type PracticePatch = Partial<Pick<Practice, 'name' | 'goal' | 'target' | 'unit' | 'wishId' | 'link' | 'pinned'>>
  & { state?: 'active' | 'paused' | 'archived' };

function checkPractice(patch: PracticePatch): PracticePatch {
  if ('target' in patch && patch.target !== undefined && !validDay(patch.target)) throw new RecordError('The target date is an exact YYYY-MM-DD date.');
  return { ...patch,
    ...(patch.name !== undefined ? { name: wholeText(patch.name, 'name', NAME_LIMIT) } : {}),
    ...(patch.goal !== undefined ? { goal: wholeText(patch.goal, 'goal', TEXT_LIMIT) } : {}),
    ...(patch.unit !== undefined ? { unit: wholeText(patch.unit, 'unit', UNIT_LIMIT) } : {}) };
}

export function newPractice(id: string, input: PracticePatch & { name: string }, now: number): Practice {
  const { state: _state, ...fields } = checkPractice(input);
  return clean({ ...fields, name: fields.name!, id, kind: 'practice', createdAt: now, updatedAt: now });
}

export function editPractice(before: Practice, input: PracticePatch, now: number): Practice {
  const { state, ...fields } = checkPractice(input);
  const patch: Partial<Practice> = { ...fields };
  if (state) {
    patch.state = state === 'active' ? undefined : state;
    // A resumed practice collects from now, never the paused interval.
    if (before.state && !patch.state) patch.resumedAt = now;
  }
  if ('state' in patch ? patch.state : before.state) {
    if (fields.pinned) throw new RecordError('Only a practice that is going on can be pinned.');
    if (before.pinned) patch.pinned = false;
  }
  return patched(before, patch, now);
}

export type SessionPatch = Partial<Pick<Entry, 'did' | 'next' | 'value' | 'unit'>> & { minutes?: number };

function sessionFields(patch: SessionPatch): Partial<Entry> {
  const { minutes, ...rest } = patch;
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) throw new RecordError('minutes is a whole number from 1 to 1440.');
  return { ...rest,
    ...(rest.did !== undefined ? { did: wholeText(rest.did, 'did', TEXT_LIMIT) } : {}),
    ...(rest.next !== undefined ? { next: wholeText(rest.next, 'next', TEXT_LIMIT) } : {}),
    ...(rest.unit !== undefined ? { unit: wholeText(rest.unit, 'unit', UNIT_LIMIT) } : {}),
    ...('minutes' in patch ? { seconds: minutes === undefined ? undefined : minutes * 60 } : {}) };
}

function checkSession(entry: Entry, unit?: string): Entry {
  const row = clean({ ...entry, unit: entry.value ? entry.unit ?? unit : undefined });
  if (row.value !== undefined && !validMeasure(row.value)) throw new RecordError('value is a plain number such as 12 or 3.5.');
  if (row.value && !row.unit) throw new RecordError('A measured value needs its unit.');
  if (!row.did && !row.value && !row.seconds && (!row.habitId || row.withdrawn)) {
    throw new RecordError('A session needs what was done, its minutes or a measured value.');
  }
  return row;
}

export function newSession(id: string, day: string, practice: Practice, input: SessionPatch, now: number): Entry {
  return checkSession({ id, kind: 'entry', day, practiceId: practice.id, ...sessionFields(input), createdAt: now, updatedAt: now }, practice.unit);
}

export function editSession(before: Entry, input: SessionPatch, practice: Practice | undefined, now: number): Entry {
  if (before.pending) throw new RecordError('A focus timer on the phone holds this session. Wait until it ends.');
  if (before.focusId && 'minutes' in input) throw new RecordError('The time of a focus session comes from its timer.');
  const next = checkSession({ ...before, ...sessionFields(input) }, practice?.unit);
  return patched(before, { ...sessionFields(input), unit: next.unit }, now);
}

export type PledgePatch = Partial<Pick<Commitment, 'text' | 'practiceId' | 'link' | 'result'>>;

export function newPledge(id: string, week: string, practiceId: string, text: string, link: Link | undefined, now: number): Commitment {
  return clean({ id, kind: 'week', week, practiceId, text: wholeText(text, 'content', TEXT_LIMIT), link, createdAt: now, updatedAt: now });
}

export function editPledge(before: Commitment, patch: PledgePatch, now: number): Commitment {
  if (before.plan && patch.link) throw new RecordError('This pledge is already on the calendar as a task, so it takes no other link.');
  const moved = patch.practiceId !== undefined && patch.practiceId !== before.practiceId;
  return patched(before, { ...patch, ...(patch.text !== undefined ? { text: wholeText(patch.text, 'content', TEXT_LIMIT) } : {}),
    // The old link belonged to the other practice.
    ...(moved && !('link' in patch) ? { link: undefined } : {}) }, now);
}

/** A page with one item added, replaced in its place, or removed. Conflict copies of other items are never touched. */
export function putItem(page: Page, before: Item | undefined, after: Item | undefined): Page {
  if (before === after) return page;
  if (!after) {
    const { id } = before!;
    return { ...page, items: page.items.filter(item => item.id !== id), deletedIds: [...page.deletedIds, id],
      ...(page.copies ? { copies: page.copies.filter(item => item.id !== id) } : {}) };
  }
  const items = before ? page.items.map(item => item.id === after.id ? after : item) : [...page.items, after];
  // One practice is pinned at a time.
  return { ...page, items: after.kind !== 'practice' || !after.pinned ? items : items.map(item =>
    item.kind === 'practice' && item.pinned && item.id !== after.id ? { ...item, pinned: false, updatedAt: after.updatedAt } : item) };
}
