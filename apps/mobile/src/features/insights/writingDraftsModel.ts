import {
  dayLines, hasWriting, type LineDay, lineFrom, type LineWriting, readLine, type ResolutionLine, type ResolutionLines,
} from '../../../../../packages/shared/resolutionLines.ts';
import { parseRecordDate } from '../../../../../packages/shared/recordDate.ts';

import type { Insight, InsightKind } from './model.ts';

/** 오늘의 한 줄 as it stands in the boxes, with the day, the 다짐 and the line it belongs to. */
export interface EveningDraft extends LineWriting {
  day: string;
  /** The line as it was when this writing began, null for a new one. */
  before: ResolutionLine | null;
  /** The ID it was last sent to be saved under. Found among the saved ones, the draft is done with. */
  sent?: string;
}
/** 깨달음 적기, or only the notes beside a text that is kept elsewhere. */
export interface NoteDraft {
  text: string;
  /** Only in the 깨달음 box, where either can be written. */
  kind?: InsightKind;
  moment: string;
  meaning: string;
  link: string;
  /** The saved notes this writing began from. */
  from?: { moment: string; meaning: string };
  /** What other apps shared into it already. */
  shares?: string[];
  sent?: string;
}
export type Draft = EveningDraft | NoteDraft;
/** By target, each one whole: an emptied box is '' in it. */
export type Drafts = Record<string, unknown>;

/** Whether the 다짐 of this ID is no longer there to be written about. */
export type Gone = (resolutionId: string) => boolean;
export const goneFrom = (items: readonly Insight[]): Gone => id => !items.some(item => item.id === id && item.kind === 'resolve');
const never: Gone = () => false;

const NEW = 'new', EVENING = 'evening:', NOTE = 'note:', LOST = 'lost:';
/** `slot` is the line, or the 다짐 of a new one, so that two lines of one day never share a draft. */
const eveningKey = (day: string, slot: string) => EVENING + day + ':' + slot;
export const noteKey = (target: string) => NOTE + target;
/** What a draft is saved to: all lines of a day are one record. */
export const targetOf = (key: string) => key.startsWith(EVENING) ? key.split(':', 2).join(':') : key;
export const CAPTURE = noteKey('capture'), BOX = noteKey('box');
export const EMPTY_NOTE: NoteDraft = { text: '', moment: '', meaning: '', link: '' };

const isText = (value: unknown): value is string => typeof value === 'string';
const fields = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

export function parseDrafts(raw: string): Drafts {
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null) return {};
    if (typeof value === 'object' && !Array.isArray(value)) return value as Drafts;
  } catch { /* Shown as it is. */ }
  return { [LOST]: raw };
}

function readEvening(key: string, value: unknown): EveningDraft | null {
  const { day, resolutionId, situation, action, kept, before, sent } = fields(value), line = before === null ? null : readLine(before);
  if (!isText(day) || !parseRecordDate(day) || !key.startsWith(eveningKey(day, '')) || !isText(resolutionId) || !resolutionId
    || !isText(situation) || !isText(action) || typeof kept !== 'boolean' || (before !== null && !line)) return null;
  return { day, resolutionId, situation, action, kept, before: line, ...(isText(sent) && { sent }) };
}

export function readNote(value: unknown): NoteDraft | null {
  const { text, kind, moment, meaning, link, from, shares, sent } = fields(value), base = fields(from);
  if (!isText(text) || !isText(moment) || !isText(meaning) || !isText(link)) return null;
  return { text, moment, meaning, link, ...((kind === 'insight' || kind === 'resolve') && { kind }), ...(isText(base.moment) && isText(base.meaning) && { from: { moment: base.moment, meaning: base.meaning } }),
    ...(Array.isArray(shares) && { shares: shares.filter(isText) }), ...(isText(sent) && { sent }) };
}

/** A new line nobody wrote in: choosing how it begins is no writing. */
export const isBlank = (draft: Draft): boolean => 'before' in draft && !draft.before && !hasWriting(draft);
/** It must not be saved under a 다짐 that is gone. A line saved while that was there may still be corrected, as long as it is in `lines`. */
export const isOrphan = (draft: EveningDraft, gone: Gone, lines?: ResolutionLines): boolean =>
  gone(draft.resolutionId) && !(draft.before && (!lines || lineFrom(dayLines(lines[draft.day]), draft.before.id)));

const WORDS = ['situation', 'action', 'text', 'moment', 'meaning', 'link'] as const;
/** The same writing for the same target, whenever it was sent. */
export const sameDraft = (a: unknown, b: unknown): boolean =>
  !!a && !!b && [...WORDS, 'kept', 'resolutionId'].every(name => fields(a)[name] === fields(b)[name]);

/** What the 깨달음 box of an older version left goes before what this one holds, once. */
export function withOldBox(now: NoteDraft | null, old: { kind: InsightKind; text: string }): NoteDraft {
  if (!now?.text.trim()) return { ...now ?? EMPTY_NOTE, ...old };
  return now.text.includes(old.text) ? now : { ...now, text: old.text.trimEnd() + '\n\n' + now.text };
}

/** What no box can take back, as plain text. */
export function lostTexts(drafts: Drafts, gone: Gone = never, lines?: ResolutionLines): [key: string, text: string][] {
  return Object.entries(drafts).flatMap(([key, value]) => {
    const evening = readEvening(key, value), orphan = !!evening && hasWriting(evening) && isOrphan(evening, gone, lines);
    if (value === null || (!orphan && (key.startsWith(EVENING) || key.startsWith(NOTE)))) return [];
    const words = WORDS.map(name => fields(value)[name]).filter(isText).filter(text => text.trim());
    return [[key, isText(value) ? value : words.join('\n') || JSON.stringify(value)]];
  });
}

/**
 * As the screens may use them. What is saved by now goes: the app may have been stopped between the save and the end of its
 * draft. Only its ID tells: the same words can be meant a second time. What can't be read makes way for new writing and waits in `lostTexts`.
 */
export function tidyDrafts(drafts: Drafts, items: readonly Insight[], lines: ResolutionLines): Drafts {
  const saved = ([key, value]: [string, unknown]) => {
    const evening = readEvening(key, value), row = evening && lines[evening.day];
    if (evening && isBlank(evening)) return true;
    if (row) {
      // Named by a later edit or a clear as well: it was saved and then written over.
      const known = [...row.gone ?? [], ...row.edits.flatMap(edit => [edit.id, ...edit.from ?? []])], shown = dayLines(row);
      if (known.includes(evening.sent ?? '')) return true;
      return !!evening.before && !hasWriting(evening) && !lineFrom(shown, evening.before.id);
    }
    const note = key.startsWith(NOTE) ? readNote(value) : null;
    if (!note) return false;
    return items.some(item => item.id === note.sent
      || (key === noteKey(item.id) && (item.moment ?? '') === note.moment.trim() && (item.meaning ?? '') === note.meaning.trim()));
  };
  const result: Drafts = {};
  for (const [key, value] of Object.entries(drafts)) {
    if (saved([key, value])) continue;
    const broken = key.startsWith(EVENING) ? !readEvening(key, value) : key.startsWith(NOTE) && !readNote(value);
    let name = broken ? LOST + key : key;
    while (broken && (name in drafts || name in result)) name += '+';
    result[name] = value;
  }
  return Object.keys(result).join() === Object.keys(drafts).join() ? drafts : result;
}

/** The notes of a saved 깨달음 as they were left. A box nobody changed shows what is saved by now. */
export function noteOf(item: Insight, drafts: Drafts): { saved: NoteDraft; left: NoteDraft | null } {
  const now = { moment: item.moment ?? '', meaning: item.meaning ?? '' }, saved = { ...EMPTY_NOTE, ...now, from: now };
  const left = readNote(drafts[noteKey(item.id)]);
  if (!left) return { saved, left };
  const from = { ...left.from ?? now };
  for (const name of ['moment', 'meaning'] as const) if (left[name] === from[name]) left[name] = from[name] = now[name];
  return { saved, left: sameDraft({ ...left, text: '', link: '' }, saved) ? null : { ...left, from } };
}

/** What one evening screen writes: its draft as it opens, and what is saved of it. */
export interface EveningPage { key: string; saved: EveningDraft; left: EveningDraft | null }

function pageOf(day: string, slot: string, before: ResolutionLine | null, resolutionId: string, left: EveningDraft | null = null): EveningPage {
  const { situation = '', action = '', kept = true } = before ?? {};
  return { key: eveningKey(day, slot), left, saved: { day, before, resolutionId: before?.resolutionId ?? resolutionId, situation, action, kept } };
}

const isAbout = ({ key, saved }: EveningPage, line: ResolutionLine) => !!saved.before && !!lineFrom([line], key.slice(eveningKey(saved.day, '').length));

/**
 * What the screen opens with: the line asked for, else what was left unsaved, the line about today's 다짐, another one of
 * the day, or an empty one. Null when there is no 다짐 to write about. Nothing of one that is `gone` opens
 * unasked: a line of it stands among the others, and what was begun without one is in `lostTexts`.
 */
export function eveningPage(day: string, row: LineDay | undefined, drafts: Drafts, activeId: string | undefined, asked?: string, gone: Gone = never): EveningPage | null {
  const lines = dayLines(row), prefix = eveningKey(day, '');
  const left = Object.keys(drafts).filter(key => key.startsWith(prefix)).flatMap(key => {
    const draft = readEvening(key, drafts[key]);
    return draft && !isBlank(draft) && !isOrphan(draft, gone) ? [pageOf(day, key.slice(prefix.length), draft.before, draft.resolutionId, draft)] : [];
  });
  const own = asked ? lineFrom(lines, asked) : undefined;
  const next = own ? undefined : left.find(page => !gone(page.saved.resolutionId));
  if (next) return next;
  const line = own ?? lines.find(item => item.resolutionId === activeId) ?? lines.find(item => !gone(item.resolutionId)) ?? (activeId ? undefined : lines[0]);
  if (line) return left.find(page => isAbout(page, line)) ?? pageOf(day, line.id, line, line.resolutionId);
  return activeId ? pageOf(day, NEW + ':' + activeId, null, activeId) : null;
}

/** The other lines of the same day. */
export const otherLines = (row: LineDay | undefined, page: EveningPage): ResolutionLine[] => dayLines(row).filter(line => !isAbout(page, line));

/** The latest day before `today` whose 오늘의 한 줄 was begun and left, with the line when one was being changed. */
export const lastUnsavedEvening = (drafts: Drafts, today: string, gone: Gone = never, lines?: ResolutionLines): { day: string; line?: string } | undefined =>
  Object.entries(drafts).flatMap(([key, value]) => {
    const draft = readEvening(key, value);
    return draft && !isBlank(draft) && !isOrphan(draft, gone, lines) ? { day: draft.day, line: draft.before?.id } : [];
  }).filter(({ day }) => day < today).sort((a, b) => a.day.localeCompare(b.day)).at(-1);
