import type { BucketWish } from '../bucket/list.ts';
import { MAX_COMMITMENT_CHARS, type MistakeEntry } from '../diary/model.ts';
import { addDays, type Commitment, type Entry, type Item, type Link, type Practice, TEXT_LIMIT } from '../growth/model.ts';
import { dayLabel } from '../growth/journal.ts';
import {
  activeResolution, type Insight, INSIGHT_KIND_LABEL, insightExtras, type InsightPatch, MAX_INSIGHT_CHARS, type ResolutionSelection,
} from '../insights/model.ts';
import { mark, plan, type Checks, type Routine } from '../../../../../packages/shared/skincare.ts';
import { parseRecordDate, reviewSaturdayKey } from '../../../../../packages/shared/recordDate.ts';
import {
  dayLines, hasWriting, type LineWriting, MAX_LINE_CHARS, type ResolutionLine, type ResolutionLines, sameWriting,
} from '../../../../../packages/shared/resolutionLines.ts';
import { placeFirst } from '../../../../../packages/shared/taskOrdering.ts';
import {
  editPledge, editPractice, editSession, newPledge, newPractice, newSession, type PracticePatch, type SessionPatch, wholeText,
} from '../../../../../packages/shared/writingEdits.ts';

import { writingCopy as copy, writingLabels } from './writingCopy.ts';

// 하루의 다짐, 실수노트, 버킷리스트, 성장 and skin checks. Pure: the screen passes what it holds. Everything that exists is
// carried whole, so a save compares the very item the card was made from and gives up when it changed meanwhile.

export const WRITING_PARAMS = [
  'commitment', 'linked_task', 'wish_done', 'goal', 'target_date', 'unit', 'wish', 'practice_state', 'source',
  'did', 'next', 'measured', 'pledge_text', 'pledge_result', 'half', 'exercise',
  'insight_moment', 'insight_meaning', 'line_situation', 'line_action', 'line_kept',
] as const;

/** What an attached 버킷리스트, 성장 or 피부 lets a request change. Never sent: only the attachment's record is. */
export interface WritingTargets {
  wishes?: readonly BucketWish[];
  practices?: readonly Practice[];
  sessions?: readonly Entry[];
  week?: string;
  pledge?: Commitment;
  /** Other versions of a session or pledge, by ID. */
  versions?: (id: string) => readonly Item[];
  skin?: { document: Routine; checks: Checks };
}
export interface WritingContext {
  insights: readonly Insight[];
  /** Every one on this phone, only to check what is named against. Never in a prompt. */
  allInsights?: readonly Insight[];
  resolution?: ResolutionSelection | null;
  /** 오늘의 한 줄 by day. Absent while unread: none can be changed. */
  lines?: ResolutionLines;
  mistakes: readonly MistakeEntry[];
  /** 다음 주 한 가지 다짐 by its Saturday. */
  commitments?: Readonly<Record<string, string>>;
  tasks: readonly { id: string; name: string }[];
  habits: readonly { id: string; name: string; archived?: boolean }[];
  attachment?: { date: string; writing?: WritingTargets };
  newId: () => string;
  /** Whether the assistant was shown this item whole. */
  shown: (item: object) => boolean;
}

export type WritingOperation =
  | { kind: 'choose_resolution' | 'clear_resolution'; id: string | null; expected: ResolutionSelection | null }
  | { kind: 'capture_insight'; item: Insight }
  | { kind: 'set_resolution_line' | 'delete_resolution_line'; date: string; before?: ResolutionLine; writing: LineWriting; about: LineAbout | null;
    removes?: boolean }
  | { kind: 'set_week_commitment'; week: string; before: string; text: string }
  | { kind: 'link_mistake_task'; id: string; before?: string; task?: string }
  | { kind: 'add_wish'; wish: { id: string; title: string } }
  | { kind: 'update_wish'; before: BucketWish; after: BucketWish }
  | { kind: 'delete_wish'; before: BucketWish }
  | { kind: 'reorder_wishes'; ids: string[] }
  | { kind: 'add_practice' | 'update_practice'; before?: Practice; after: Practice }
  | { kind: 'log_practice' | 'update_practice_log'; before?: Entry; after: Entry }
  | { kind: 'set_practice_pledge'; before?: Commitment; after: Commitment }
  | { kind: 'delete_practice_log'; before: Entry; other: readonly Item[] }
  | { kind: 'delete_practice_pledge'; before: Commitment; other: readonly Item[] }
  | { kind: 'check_skin'; date: string; step?: string; checked: boolean };
type Kind = WritingOperation['kind'];
/** The 다짐 of a line as the card named it. Under the same ID it can say something else by the time it is approved. */
export type LineAbout = Pick<Insight, 'id' | 'kind' | 'text'>;
export function lineAbout(insights: readonly Insight[], id: string): LineAbout | null {
  const item = insights.find(row => row.id === id && row.kind === 'resolve');
  return item ? { id, kind: item.kind, text: item.text } : null;
}
export const isWritingKind = (kind: string): kind is Kind => Object.hasOwn(writingLabels, kind);
export const isWritingOperation = (op: { kind: string }): op is WritingOperation & { title: string; detail: string } => isWritingKind(op.kind);

const allowed: Record<Kind, readonly string[]> = {
  capture_insight: ['insight_text', 'insight_kind', 'insight_moment', 'insight_meaning'],
  set_resolution_line: ['date', 'line_situation', 'line_action', 'line_kept'], delete_resolution_line: ['date'],
  choose_resolution: [], clear_resolution: [], set_week_commitment: ['date', 'commitment'], link_mistake_task: ['linked_task'],
  add_wish: ['title'], update_wish: ['title', 'wish_done'], reorder_wishes: ['ordered_ids'], delete_wish: [],
  add_practice: ['title', 'goal', 'target_date', 'unit', 'pinned', 'source'],
  update_practice: ['title', 'goal', 'target_date', 'unit', 'wish', 'pinned', 'practice_state', 'source'],
  log_practice: ['date', 'did', 'next', 'duration_minutes', 'measured', 'unit'],
  update_practice_log: ['did', 'next', 'duration_minutes', 'measured', 'unit'], delete_practice_log: [],
  set_practice_pledge: ['pledge_text', 'pledge_result', 'source'], delete_practice_pledge: [],
  check_skin: ['half', 'checked', 'exercise'],
};
const needsTarget = new Set<Kind>(['choose_resolution', 'link_mistake_task', 'update_wish', 'delete_wish', 'update_practice', 'log_practice',
  'update_practice_log', 'delete_practice_log', 'set_practice_pledge', 'delete_practice_pledge']);
const snippet = (text: string) => { const line = text.replace(/\s+/g, ' '); return line.length > 60 ? line.slice(0, 60) + '…' : line; };
/** Text for the prompt. A beginning says that it is one, so it is never taken for the whole. */
export const cutText = (text: string, limit: number) => text.length > limit ? text.slice(0, limit) + '…(cut)' : text;
const lines = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');
const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(' ');
/** The week as 성장 writes it. A card may be about one that is over. */
const weekName = (week: string) => dayLabel(week) + ' – ' + dayLabel(addDays(week, 6));

/**
 * 그때의 나 and 내 말로 푼 뜻 as a request gives them: "clear" empties one, a missing one stays. What it empties or replaces in
 * `held` is named whole, and emptying asks like a deletion (`removes`).
 */
export function extrasPatch(get: (key: string) => string | undefined, held?: Insight):
  { patch: Pick<InsightPatch, 'moment' | 'meaning'>; detail: string[]; removes: boolean } {
  const patch: Pick<InsightPatch, 'moment' | 'meaning'> = {}, detail: string[] = [];
  let removes = false;
  for (const name of ['moment', 'meaning'] as const) {
    const value = get('insight_' + name);
    if (value === undefined) continue;
    patch[name] = value === 'clear' ? '' : wholeText(value, name, MAX_INSIGHT_CHARS);
    const old = held?.[name], clears = value === 'clear';
    removes ||= clears && !!old;
    detail.push(clears ? old ? copy.removed(copy[name], old) : copy.cleared(copy[name]) : copy[name] + ': ' + value + (old ? ' · ' + copy.replaces(old) : ''));
  }
  return { patch, detail, removes };
}

/** Null for anything that names no live item, breaks a limit or changes nothing. Text is never shortened to fit. */
export function parseWritingOperation(kind: Kind, id: string, fields: ReadonlyMap<string, unknown>, w: WritingContext, today: string):
  (WritingOperation & { title: string; detail: string }) | null {
  if (needsTarget.has(kind) !== !!id && kind !== 'check_skin') return null;
  if (![...fields].every(([key, value]) => allowed[kind].includes(key) && typeof value === 'string' && value.trim())) return null;
  try { return parse(kind, id, new Map([...fields].map(([key, value]) => [key, (value as string).trim()])), w, today); } catch { return null; }
}

function parse(kind: Kind, id: string, fields: ReadonlyMap<string, string>, w: WritingContext, today: string):
  (WritingOperation & { title: string; detail: string }) | null {
  const link = w.attachment, held = link?.writing, now = Date.now();
  /** "clear" empties a field, and a missing one stays as it is. */
  const set = <K extends string, V>(key: string, name: K, read: (value: string) => V) => fields.has(key)
    ? { [name]: fields.get(key) === 'clear' ? undefined : read(fields.get(key)!) } as Partial<Record<K, V>> : {};
  const same = (value: string) => value;
  const flag = (key: string) => {
    const value = fields.get(key);
    if (value !== undefined && value !== 'true' && value !== 'false') throw new Error(key);
    return value === undefined ? undefined : value === 'true';
  };
  const live = (since: number, own?: string) => (value: string): Link => {
    const [type, target] = value.split(':');
    const known = type === 'habit' ? w.habits.find(item => item.id === target && !item.archived) : type === 'task' ? w.tasks.find(item => item.id === target) : undefined;
    if (!known || held?.practices?.some(item => item.id !== own && !item.state && item.link?.kind === type && item.link.id === target)) throw new Error('source');
    return { kind: type as Link['kind'], id: target, since };
  };
  const sourceName = (value: Link | undefined) => value && (value.kind === 'habit' ? w.habits : w.tasks).find(item => item.id === value.id)?.name;
  const changed = (key: string, name: string, value?: string) => fields.has(key) && (fields.get(key) === 'clear' ? copy.cleared(name) : name + ': ' + (value ?? fields.get(key)));

  switch (kind) {
    case 'choose_resolution':
    case 'clear_resolution': {
      if (w.resolution === undefined) return null;
      const active = activeResolution(w.insights, w.resolution);
      const item = kind === 'choose_resolution' ? w.insights.find(row => row.id === id && row.kind === 'resolve') : active;
      if (!item || (kind === 'choose_resolution' && active?.id === id)) return null;
      return { kind, id: kind === 'choose_resolution' ? id : null, expected: w.resolution, title: snippet(item.text),
        detail: kind === 'clear_resolution' ? copy.resolutionOff : active ? copy.replaces(snippet(active.text)) : '' };
    }
    case 'capture_insight': {
      const text = wholeText(fields.get('insight_text'), 'insight_text', MAX_INSIGHT_CHARS), type = fields.get('insight_kind') ?? 'insight';
      if ((type !== 'insight' && type !== 'commitment') || ['insight_moment', 'insight_meaning'].some(key => fields.get(key) === 'clear')) return null;
      const { patch, detail } = extrasPatch(key => fields.get(key));
      return { kind, title: snippet(text), detail: lines(INSIGHT_KIND_LABEL[type === 'commitment' ? 'resolve' : 'insight'], text !== snippet(text) && text, ...detail), item: { id: w.newId(), kind: type === 'commitment' ? 'resolve' : 'insight', text,
        createdAt: new Date(now).toISOString(), ...insightExtras(patch) } };
    }
    case 'set_resolution_line':
    case 'delete_resolution_line': {
      const date = fields.get('date') ?? today;
      if (!w.lines || !parseRecordDate(date) || date > today) return null;
      const active = activeResolution(w.insights, w.resolution ?? null), rows = dayLines(w.lines[date]);
      // An earlier line keeps the 다짐 it was written for.
      const before = rows.find(row => row.resolutionId === active?.id) ?? rows[0], resolutionId = before?.resolutionId ?? active?.id;
      if (!resolutionId) return null;
      const about = lineAbout(w.allInsights ?? [], resolutionId);
      if (!about) return null;
      const of = copy.about(about.text);
      if (kind === 'delete_resolution_line') {
        return before ? { kind, date, before, about, writing: { resolutionId, situation: '', action: '', kept: before.kept }, title: date, detail: lines(of, copy.blanksOf(before)) } : null;
      }
      const blank = (key: string, old = '') => fields.get(key) === 'clear' ? '' : fields.has(key) ? wholeText(fields.get(key), key, MAX_LINE_CHARS) : old;
      const writing = { resolutionId, situation: blank('line_situation', before?.situation), action: blank('line_action', before?.action), kept: flag('line_kept') ?? before?.kept ?? true };
      if (!hasWriting(writing) || (before && sameWriting(before, writing))) return null;
      const removes = !!before && (['situation', 'action'] as const).some(name => before[name].trim() && !writing[name]);
      return { kind, date, before, about, writing, ...(removes && { removes }), title: date,
        detail: lines(of, copy.blanksOf(writing), before && copy.current(copy.blanksOf(before))) };
    }
    case 'set_week_commitment': {
      const day = parseRecordDate(fields.get('date') ?? today), value = fields.get('commitment');
      if (!day || !value || !w.commitments) return null;
      const week = reviewSaturdayKey(day), before = w.commitments[week] ?? '', text = value === 'clear' ? '' : wholeText(value, 'commitment', MAX_COMMITMENT_CHARS);
      if (before === text) return null;
      return { kind, week, before, text, title: text || snippet(before), detail: lines(week, !text ? copy.cleared(copy.commitment) : before && copy.replaces(snippet(before))) };
    }
    case 'link_mistake_task': {
      const entry = w.mistakes.find(row => row.id === id), value = fields.get('linked_task');
      const task = w.tasks.find(row => row.id === value);
      if (!entry || !value || (!task && (value !== 'clear' || !entry.taskId)) || task?.id === entry.taskId) return null;
      return { kind, id, before: entry.taskId, task: task?.id, title: snippet(entry.rawText), detail: task ? task.name : copy.unlinkTask };
    }
    case 'add_wish': {
      const title = wholeText(fields.get('title'), 'title', 300);
      return held?.wishes?.some(wish => wish.title === title) ? null : { kind, wish: { id: w.newId(), title }, title, detail: '' };
    }
    case 'update_wish':
    case 'delete_wish': {
      const before = held?.wishes?.find(wish => wish.id === id);
      if (!before || !w.shown({ id: before.id, title: before.title, done: before.done })) return null;
      const other = before.alternatives?.length ?? 0;
      if (kind === 'delete_wish') return { kind, before, title: before.title, detail: sentences(copy.deleteWish, other > 0 && copy.otherTitles(other)) };
      const after = { ...before, title: fields.has('title') ? wholeText(fields.get('title'), 'title', 300) : before.title, done: flag('wish_done') ?? before.done };
      if (after.title === before.title && after.done === before.done) return null;
      return { kind, before, after, title: before.title,
        detail: lines(after.title !== before.title && '→ ' + after.title, after.done !== before.done && (after.done ? copy.done : copy.notDone)) };
    }
    case 'reorder_wishes': {
      const ids = fields.get('ordered_ids')?.split(',').map(token => token.trim()) ?? [];
      const rows = held?.wishes?.map(({ id: key, title }, position) => ({ id: key, title, position }));
      if (!rows || !placeFirst(rows, ids)) return null;
      const names = ids.map(key => rows.find(row => row.id === key)!.title);
      return { kind, ids, title: names[0], detail: names.join(' → ') };
    }
    case 'add_practice':
    case 'update_practice': {
      const before = kind === 'update_practice' ? held?.practices?.find(item => item.id === id) : undefined;
      if (kind === 'update_practice' && (!before || !w.shown(before))) return null;
      const state = fields.get('practice_state');
      if (state !== undefined && state !== 'active' && state !== 'paused' && state !== 'archived') return null;
      const wish = (title: string) => {
        const row = held?.wishes?.find(item => item.title === title);
        if (!row) throw new Error('wish');
        return row.id;
      };
      const patch: PracticePatch = { ...set('goal', 'goal', same), ...set('target_date', 'target', same), ...set('unit', 'unit', same),
        ...set('wish', 'wishId', wish), ...set('source', 'link', live(now, id)), ...(fields.has('title') ? { name: fields.get('title')! } : {}),
        ...(fields.has('pinned') ? { pinned: flag('pinned')! } : {}), ...(state ? { state } : {}) };
      const after = before ? editPractice(before, patch, now) : newPractice(w.newId(), { ...patch, name: wholeText(fields.get('title'), 'title', 100) }, now);
      if (after === before) return null;
      return { kind, before, after, title: (before ?? after).name, detail: lines(before && before.name !== after.name && '→ ' + after.name,
        changed('goal', copy.goal), changed('target_date', copy.target), changed('unit', copy.unit), changed('wish', copy.wish),
        fields.has('source') && (sourceName(after.link) ?? copy.unlinked), fields.has('pinned') && (after.pinned ? copy.pin : copy.unpin), state && copy.states[state]) };
    }
    case 'log_practice':
    case 'update_practice_log': {
      const minutes = (value: string) => /^\d+$/.test(value) ? Number(value) : NaN;
      const patch: SessionPatch = { ...set('did', 'did', same), ...set('next', 'next', same), ...set('duration_minutes', 'minutes', minutes),
        ...set('measured', 'value', same), ...set('unit', 'unit', same) };
      const before = kind === 'update_practice_log' ? held?.sessions?.find(item => item.id === id) : undefined;
      const practice = held?.practices?.find(item => item.id === (before ? before.practiceId : id));
      const day = before?.day ?? fields.get('date') ?? link?.date;
      if ((kind === 'update_practice_log' && (!before || !w.shown(before))) || !day || !parseRecordDate(day) || day > today) return null;
      if (!before && (!practice || practice.state || !w.shown(practice))) return null;
      const after = before ? editSession(before, patch, practice, now) : newSession(w.newId(), day, practice!, patch, now);
      if (after === before) return null;
      return { kind, before, after, title: day + (practice ? ' ' + practice.name : ''), detail: lines(changed('did', copy.did, after.did), changed('duration_minutes', copy.time, fields.get('duration_minutes') + '분'),
        changed('measured', copy.measured, after.value + ' ' + after.unit), changed('next', copy.next, after.next)) };
    }
    case 'set_practice_pledge': {
      const practice = held?.practices?.find(item => item.id === id && !item.state), before = held?.pledge, week = held?.week;
      if (!practice || !week || !w.shown(practice) || (before && !w.shown(before))) return null;
      const result = fields.get('pledge_result'), past = addDays(week, 6) < today;
      if (result !== undefined && result !== 'done' && result !== 'some' && result !== 'closed' && result !== 'clear') return null;
      if ((past && (!before || before.practiceId !== id || fields.has('source'))) || (result && (!before || week > today))) return null;
      const source: { link?: Link } = set('source', 'link', live(now, id)), text = fields.get('pledge_text');
      // Another 연습 takes the pledge over only with words of its own.
      const from = before && before.practiceId !== id ? held?.practices?.find(item => item.id === before.practiceId)?.name ?? '' : undefined;
      if (text === 'clear' || (from !== undefined && !text)) return null;
      const after = before ? editPledge(before, { practiceId: id, ...(text ? { text } : {}), ...source, ...(result ? { result: result === 'clear' ? undefined : result } : {}) }, now)
        : newPledge(w.newId(), week, id, wholeText(text, 'pledge_text', TEXT_LIMIT), source.link, now);
      if (after === before) return null;
      return { kind, before, after, title: practice.name + ' · ' + weekName(week), detail: lines(after.text, before && before.text !== after.text && copy.replaces(snippet(before.text)), from && copy.moved(from),
        fields.has('source') ? sourceName(after.link) ?? copy.unlinked : before?.link && !after.link && copy.unlinked, result && (result === 'clear' ? copy.cleared(copy.result) : copy.results[result])) };
    }
    case 'delete_practice_log': {
      const before = held?.sessions?.find(item => item.id === id), other = held?.versions?.(id) ?? [];
      if (!before || before.pending || !w.shown(before)) return null;
      return { kind, before, other, title: lines(before.day, before.did && snippet(before.did)), detail: sentences(copy.deleteLog, !!other.length && copy.otherVersions(other.length)) };
    }
    case 'delete_practice_pledge': {
      const before = held?.pledge, other = held?.versions?.(id) ?? [];
      if (before?.id !== id || !w.shown(before)) return null;
      return { kind, before, other, title: snippet(before.text) + ' · ' + weekName(before.week), detail: sentences(copy.deletePledge, !!other.length && copy.otherVersions(other.length)) };
    }
    case 'check_skin': {
      if (!held?.skin || link?.date !== today) return null;
      const { document, checks } = held.skin, exercise = flag('exercise');
      if (exercise !== undefined) {
        if (id || fields.size !== 1 || exercise === checks.exercise) return null;
        return { kind, date: today, checked: exercise, title: today, detail: exercise ? copy.exerciseOn : copy.exerciseOff };
      }
      const half = ['morning', 'evening'].indexOf(fields.get('half') ?? ''), checked = flag('checked');
      if (half < 0 || checked === undefined) return null;
      const step = plan(document, (new Date(today).getUTCDay() + 6) % 7, half, checks.exercise).steps.find(item => item.id === id);
      if (!step || !w.shown(step) || checks.checked.includes(mark(half, step)) === checked) return null;
      return { kind, date: today, step: mark(half, step), checked, title: step.text, detail: lines(copy.halves[half], checked ? copy.done : copy.notDone) };
    }
  }
}

export const writingPrompt = '- capture_insight: a new 깨달음 or 다짐 together with 그때의 나 (where the owner was, doing what, why it struck them) and/or its meaning in their own words. No target. insight_text required, insight_moment and/or insight_meaning, optional insight_kind (insight or commitment). Without either of the two use add_insight.\n'
  + '- 오늘의 한 줄 (resolutionLines in screen_state, usually one a day about the 하루의 다짐): set_resolution_line: no target, optional date (today or earlier), line_situation = the words before 때 ("답장이 짧게 왔을"), line_action = what the owner did, line_kept true or false. When it was missed (false), line_action is what they will do next time. One blank alone is enough. A day can hold more than one line: this changes the one about the 하루의 다짐 chosen now, or the latest. A missing param keeps what is there and "clear" empties it. For a new line a 하루의 다짐 must be chosen. Only what the owner told you happened. Never remind, praise or blame them for a missing day. delete_resolution_line: optional date, only on explicit request.\n'
  + '- 하루의 다짐: choose_resolution target_id = an existing commitment ID from insights, no params. clear_resolution: no target or params, only while an entry is marked active_resolution. The entry stays.\n'
  + '- set_week_commitment (실수노트 다음 주 한 가지 다짐): commitment = the full text in the owner\'s words (1–2000), or "clear"; optional date in that week. It replaces the text now there (weekCommitments), so only on explicit request, and never when that week has one you cannot see. link_mistake_task: target_id from mistakes, linked_task = an open task ID or "clear".\n'
  + '- 버킷리스트: add_wish: title only. The rest needs an attached 버킷리스트: update_wish target_id with title and/or wish_done (true/false), reorder_wishes ordered_ids = 2 or more IDs that come first, delete_wish target_id only.\n'
  + '- 성장: add_practice: title, optional goal, target_date, unit, pinned, source. The rest needs an attached 성장. update_practice: target_id and only what changes, also wish (exact 버킷리스트 title) and practice_state active, paused or archived (보관, the only way to remove a practice). "clear" empties goal, target_date, unit, wish or source. source = "habit:<habit ID>" or "task:<task ID>". '
  + 'log_practice: target_id = practice ID, did, duration_minutes, or measured (a number) with unit, optional next and date (today or earlier). update_practice_log: target_id = an entry of the attached day. '
  + 'set_practice_pledge (이번 주 한 가지): target_id = practice ID, pledge_text, optional source, for the attached week only; it edits the one already there (for another practice only with a new pledge_text), where pledge_result done, some, closed or clear is possible too. delete_practice_log and delete_practice_pledge: the entry\'s own ID.\n'
  + '- 피부: with an attached 피부 of today only. check_skin: target_id = a step ID of today\'s routine, half morning or evening, checked true or false. Or exercise true or false alone, without a target.\n'
  + '- For all of these keep the owner\'s own wording, never invent a record, and ask for 자료 → 버킷리스트, 성장 or 피부 when it is missing.\n';
