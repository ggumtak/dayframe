import { DamagedRecord, diaryKey, legacyMemoCopiesKey, mistakeMemoKey, readRecords, weeklyMemoKey } from '@/features/sync/records';
import { recordStorage } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import { unreadableDays } from './handoff';
import {
  addMistakeEntry,
  applyOrganizedWeek,
  clearDiaryOtherTexts as clearDiaryOtherTextsInMap,
  joinDiaryText,
  deleteDiaryEntry,
  deleteMistakeEntry,
  type DiaryMap,
  EMPTY_MISTAKE_STATE,
  markWeekOrganizeError,
  markWeekOrganizing,
  markWeekPending,
  mergeDiaryMaps,
  mergeMistakeStates,
  linkMistakeTask,
  type MistakeEntry,
  type MistakeField,
  mistakeFieldEntry,
  mistakeFieldText,
  type MistakeStoreState,
  type OrganizedMistakeWeekInput,
  parseDiaryMap,
  parseMistakeStoreState,
  restoreDiaryOtherTexts,
  serializeDiaryMap,
  setWeeklyCommitment,
  toggleMistakeReviewed,
  saveMistakeEdit,
  saveMistakeField,
  updateMistakeFixPlan,
  updateMistakeRawText,
  upsertDiaryEntry,
  countDiaryNote, withDiaryNote,
} from './model';
import { hydrateWeeklyMemos, memoCopies, parseWeeklyMemos, type WeeklyMemos, writeWeeklyMemo } from './weeklyMemo';

export const DIARY_STORAGE_KEY = diaryKey;
export const MISTAKE_STORAGE_KEY = 'dayframe-mistake-notes-v1';

let diaryReadFailed = false;
const diaryStore = createLocalStore<DiaryMap>({
  key: DIARY_STORAGE_KEY,
  initial: {},
  parse: parseDiaryMap,
  serialize: serializeDiaryMap,
  mergeOnHydrate: mergeDiaryMaps,
  accountScoped: true,
  onError: operation => {
    diaryReadFailed ||= operation === 'read';
    warnLocalWrite(operation);
  },
});

// Old builds still own this string. Expose only readers to the weekly editor.
export const { useValue: useLegacyMemo } = createLocalStore<string>({
  key: mistakeMemoKey,
  initial: '',
  parse: raw => {
    const text: unknown = JSON.parse(raw);
    return typeof text === 'string' ? text : '';
  },
  accountScoped: true,
});

export const { useValue: useLegacyMemoCopies } = createLocalStore<string[]>({
  key: legacyMemoCopiesKey,
  initial: [],
  parse: raw => memoCopies(JSON.parse(raw)),
  accountScoped: true,
});

export const weeklyMemos = createLocalStore<WeeklyMemos>({
  key: weeklyMemoKey,
  initial: {},
  parse: parseWeeklyMemos,
  mergeOnHydrate: hydrateWeeklyMemos,
  accountScoped: true,
  onError: warnLocalWrite,
});

export function getWeeklyMemo(week: string): string {
  return weeklyMemos.get()[week]?.content ?? '';
}

export function saveWeeklyMemo(week: string, content: string, expected: string): void {
  weeklyMemos.set(map => writeWeeklyMemo(map, week, content, expected));
}

const mistakeStore = createLocalStore<MistakeStoreState>({
  key: MISTAKE_STORAGE_KEY,
  initial: EMPTY_MISTAKE_STATE,
  parse: parseMistakeStoreState,
  mergeOnHydrate: mergeMistakeStates,
  accountScoped: true,
  onError: warnLocalWrite,
});

/**
 * For a caller that reads 관찰일기 and 실수노트 at once, without a screen that has loaded them. Reads end in order, so when
 * the last one is back the stores hold what is on disk.
 */
export async function loadDiaryStores(): Promise<void> {
  diaryStore.get();
  mistakeStore.get();
  await recordStorage.getItem(DIARY_STORAGE_KEY).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------
// 관찰일기 (Thought Diary) store actions

export function useDiaryMap(): DiaryMap {
  return diaryStore.useValue();
}

export function getDiaryMap(): DiaryMap {
  return diaryStore.get();
}

/** `unreadable`: days that are stored but broken. They must never pass for days without writing. */
export interface ReadyDiary { map: DiaryMap; unreadable: string[] }

/**
 * The whole diary, for handing it to someone. Waits for the disk and every write before it, and rejects when the stored
 * diary can't be read (DamagedRecord when it is broken or incomplete), so that never looks like an empty diary.
 * Reads only: nothing here is saved again.
 */
export async function readyDiary(): Promise<ReadyDiary> {
  diaryStore.get();
  const raw = await recordStorage.getWhole(DIARY_STORAGE_KEY);
  if (!readRecords(DIARY_STORAGE_KEY, raw)) throw new DamagedRecord();
  // The store read the disk before this did, so memory is the newest: after a failed write it alone holds new words, and
  // the disk still holds a deleted day. Only a store that could not read needs the disk's days.
  const map = diaryReadFailed ? { ...(raw ? parseDiaryMap(raw) : {}), ...diaryStore.get() } : diaryStore.get();
  return { map, unreadable: raw ? unreadableDays(JSON.parse(raw)).filter(date => !map[date]) : [] };
}

export function saveDiaryContent(date: string, content: string, promptUsed?: string | null, initialText?: string): void {
  const nowIso = new Date().toISOString();
  diaryStore.set(prev => {
    const prior = prev[date];
    if (prior && initialText !== undefined && prior.content !== initialText && prior.content !== content) {
      if (!content.trim()) return prev;
      const next = upsertDiaryEntry(prev, date, content, nowIso, promptUsed);
      return { ...next, [date]: { ...next[date], otherTexts: [...new Set([...(prior.otherTexts ?? []), prior.content])] } };
    }
    return upsertDiaryEntry(prev, date, content, nowIso, promptUsed);
  });
}

/**
 * What the widget's window wrote goes to the end of that day. Resolves once it is on disk and rejects when it isn't, so the
 * widget's copy is kept until then. `seen`: as in `withDiaryNote`.
 */
export function addDiaryNote(date: string, text: string, seen: number | null): Promise<void> {
  return diaryStore.commit(map => withDiaryNote(map, date, text, seen, new Date().toISOString()));
}

/** Rejects while the diary cannot be read. */
export async function seenDiaryNote(date: string, text: string): Promise<number> {
  return countDiaryNote(await diaryStore.getWhenReady(), date, text);
}

/**
 * 에일리's 일기 쓰기. What 덮어쓰기 replaces stays under 이 날짜의 다른 기록 (`kept`).
 * Null when all of it doesn't fit: nothing changes.
 * The undo puts the day back, and keeps the other device's text and words typed since.
 */
export function writeDiary(date: string, text: string, mode: 'append' | 'replace'): { undo: () => void; kept: boolean } | null {
  const before = getDiaryMap()[date];
  const old = before?.content ?? '';
  const next = joinDiaryText(mode === 'replace' ? '' : old, text);
  if (next === null) return null;
  const kept = mode === 'replace' && !!old.trim() && old !== next;
  const copied = kept && !before?.otherTexts?.includes(old);
  diaryStore.set(map => {
    const written = upsertDiaryEntry(map, date, next, new Date().toISOString());
    return copied ? { ...written, [date]: { ...written[date], otherTexts: [...(written[date].otherTexts ?? []), old] } } : written;
  });
  return { kept, undo: () => {
    saveDiaryContent(date, old, before?.promptUsed ?? null, next);
    const day = getDiaryMap()[date];
    if (copied && day?.content === old) clearDiaryOtherTexts(date, day.otherTexts?.indexOf(old) ?? -1);
  } };
}

export function removeDiaryEntry(date: string): void {
  diaryStore.set((prev) => deleteDiaryEntry(prev, date));
}

/** A command undo must never overwrite more recent edits or lose a conflict copy. */
export function restoreDeletedDiary(entry: DiaryMap[string]): boolean {
  if (diaryStore.get()[entry.date]) return false;
  diaryStore.set(prev => ({ ...prev, [entry.date]: entry }));
  return true;
}

/** The last mistake in a week can carry a review. Restore both, only if no further change was made. False when there was one. */
export function restoreMistakeChange(before: MistakeStoreState, after: MistakeStoreState): boolean {
  if (mistakeStore.get() !== after) return false;
  mistakeStore.set(() => before);
  return true;
}

/**
 * 본문에 붙이기. The other text is let go only once all of it is in the entry. False when it doesn't fit: nothing changes.
 * `append` is the open editor, which holds words that are not saved yet.
 */
export function moveOtherTextIntoDiary(date: string, text: string, append?: ((text: string) => boolean) | null): boolean {
  // Already moved: a second tap came before the list was redrawn.
  if (!getDiaryMap()[date]?.otherTexts?.includes(text)) return true;
  if (append) {
    if (!append(text)) return false;
  } else {
    const next = joinDiaryText(getDiaryMap()[date]?.content ?? '', text);
    if (next === null) return false;
    saveDiaryContent(date, next);
  }
  // By its text: a sync may have moved the list since it was drawn.
  const index = getDiaryMap()[date]?.otherTexts?.indexOf(text) ?? -1;
  if (index >= 0) clearDiaryOtherTexts(date, index);
  return true;
}

export function clearDiaryOtherTexts(date: string, index?: number): void {
  diaryStore.set((prev) => clearDiaryOtherTextsInMap(prev, date, index));
}

/** 지우기 of one copy (by its text: a sync may have moved the list since it was drawn) or of all. Returns the undo. */
export function dismissOtherTexts(date: string, text?: string): (() => void) | null {
  const before = getDiaryMap()[date];
  const texts = (before?.otherTexts ?? []).filter((item) => text === undefined || item === text);
  if (!before || !texts.length) return null;
  clearDiaryOtherTexts(date, text === undefined ? undefined : before.otherTexts?.indexOf(text));
  return () => diaryStore.set((prev) => restoreDiaryOtherTexts(prev, before, texts));
}

// ---------------------------------------------------------------------------------------------------------
// 실수노트 (Mistake Note) store actions

export function useMistakeStore(): MistakeStoreState {
  return mistakeStore.useValue();
}

export function getMistakeStore(): MistakeStoreState {
  return mistakeStore.get();
}

export function createMistake(date: string, rawText: string): string {
  const id = uuid();
  const nowIso = new Date().toISOString();
  mistakeStore.set((prev) => addMistakeEntry(prev, { id, date, rawText, nowIso }));
  return id;
}

export function editMistake(id: string, rawText: string): void {
  const nowIso = new Date().toISOString();
  mistakeStore.set((prev) => updateMistakeRawText(prev, id, rawText, nowIso));
}

/** From the edit sheet: `opened` is the note as the sheet showed it. True when the text became a note of its own. */
export function saveOpenedMistake(opened: MistakeEntry, rawText: string): boolean {
  const id = uuid(), nowIso = new Date().toISOString();
  mistakeStore.set(prev => saveMistakeEdit(prev, opened, rawText, id, nowIso));
  return mistakeStore.get().entries.some(entry => entry.id === id);
}

export function saveMistakeTask(id: string, taskId: string | undefined, expected?: string): void {
  const nowIso = new Date().toISOString();
  mistakeStore.set(prev => linkMistakeTask(prev, id, taskId, expected, nowIso));
}

export function saveMistakeFixPlan(id: string, fixPlan: string): void {
  const nowIso = new Date().toISOString();
  mistakeStore.set((prev) => updateMistakeFixPlan(prev, id, fixPlan, nowIso));
}

/** For a field that saves itself, see `saveMistakeField`. Returns what the field holds now, and the text's own entry. */
export function autoSaveMistakeField(field: MistakeField, text: string, from: string, own?: string) {
  const saved = saveMistakeField(mistakeStore.get(), field, text, from, new Date().toISOString(), own);
  mistakeStore.set(saved.state);
  return { stored: mistakeFieldText(saved.state, field), own: saved.own };
}

/** The entry of its own that `text`, typed into the field, was given by a sync. */
export function mistakeFieldSplit(field: MistakeField, text: string): string | undefined {
  return mistakeFieldEntry(mistakeStore.get(), field, text);
}

export function toggleMistakeDone(id: string): void {
  const nowIso = new Date().toISOString();
  mistakeStore.set((prev) => toggleMistakeReviewed(prev, id, nowIso));
}

export function removeMistake(id: string): void {
  mistakeStore.set((prev) => deleteMistakeEntry(prev, id));
}

export function saveWeeklyCommitment(weekSaturday: string, weeklyCommitment: string): void {
  const nowIso = new Date().toISOString();
  mistakeStore.set((prev) => setWeeklyCommitment(prev, weekSaturday, weeklyCommitment, nowIso));
}

export function setWeekOrganizing(weekSaturday: string): void {
  mistakeStore.set((prev) => markWeekOrganizing(prev, weekSaturday));
}

export function setWeekPending(weekSaturday: string): void {
  mistakeStore.set((prev) => markWeekPending(prev, weekSaturday));
}

export function setWeekOrganizeError(weekSaturday: string): void {
  mistakeStore.set((prev) => markWeekOrganizeError(prev, weekSaturday));
}

export function applySonnetOrganizedWeek(
  weekSaturday: string,
  organized: OrganizedMistakeWeekInput,
  sentRawById?: ReadonlyMap<string, string>,
): void {
  const nowIso = new Date().toISOString();
  mistakeStore.set((prev) => applyOrganizedWeek(prev, weekSaturday, organized, nowIso, sentRawById));
}
