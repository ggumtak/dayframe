import { claimedAccountId } from '@/data/client';

import { currentList } from '../bucket/state';
import { weekSaturdayFor, parsePlainDate } from '../diary/model';
import { diaryAttachment, diaryStartPreference, readDiaryStart } from '../diary/handoff';
import { readyDiary, weeklyMemos } from '../diary/store';
import { weekOf } from '../growth/journal';
import { current } from '../growth/state';
import { type Commitment, type Entry, type Practice, practicesKey } from '../growth/model';
import { logicalToday } from '../../lib/dayMath';
import { title as freeNotes } from '../notes/copy';
import { notesAttachment } from '../notes/handoff';
import { liveNotes } from '../notes/list';
import { flushWriters } from '../notes/writer';
import { readingAttachment } from '../reading/assistant';
import { reading } from '../reading/copy';
import { getPreference } from '../settings/accountPreferences';
import type { StartOfWeek } from '../settings/prefs';
import { checksOf, fileOf } from '../skin/state';
import { accessBucket, accessEbooks, accessGrowth, accessNotes, accessPrograms, accessReading, accessSkin, accessWorkoutPair, accessWorkouts, notesProtection, programProtection, recoveryRow } from '../sync/storage';
import { programAi } from '../workout/program/copy';
import { programAttachment } from './programWriting';
import { previousRoutines } from './routineEditing';
import { skinAttachment } from './skinEditing';
import { workoutAttachment } from './workoutWriting';
import type { WritingTargets } from './writingCommands';
import { personalKey, personalValue } from '../../../../../packages/shared/personalRecords';
import { routinesKey, workoutBackupKey } from '../../../../../packages/shared/workout';
import type { Workspace } from './workspaceCommands';

export const attachments = ['주간 메모', '관찰일기', '버킷리스트', '성장', '피부', '운동', programAi.area, reading, freeNotes] as const;
export type Attachment = typeof attachments[number];

export async function loadAttachment(owner: string, area: Attachment, date: string, start: StartOfWeek, zone: string, dayStart: number, request = ''): Promise<Workspace['attachment']> {
  let record: unknown;
  let writing: WritingTargets | undefined;
  if (area === reading) {
    return readingAttachment(await accessReading(owner), owner, logicalToday(zone, dayStart).toString(), request,
      await accessEbooks(owner).catch(() => undefined));
  }
  if (area === programAi.area) {
    return programAttachment(await accessWorkoutPair(owner), owner, date, zone, dayStart, start, programProtection(owner));
  }
  if (area === '주간 메모') {
    const week = weekSaturdayFor(parsePlainDate(date)!).toString();
    const prior = weeklyMemos.get()[week];
    const row = recoveryRow(owner, personalKey('weekly_memo', week));
    return { area, date: week, record: personalValue('weekly_memo', week, prior), revision: row?.revision ?? 0, prior };
  }
  if (area === '관찰일기') {
    const { map, unreadable } = await readyDiary();
    if (claimedAccountId() !== owner) throw new Error('Account changed');
    record = diaryAttachment(map, readDiaryStart(getPreference(diaryStartPreference)), dayStart, unreadable);
  }
  if (area === '버킷리스트') {
    const list = currentList(await accessBucket(owner));
    record = personalValue('bucket', undefined, list);
    writing = { wishes: list.wishes };
  }
  if (area === '성장') {
    const book = await accessGrowth(owner);
    const week = weekOf(date, start);
    const pages = [current(book.get(personalKey('practice_day', date))), current(book.get(personalKey('practice_week', week)))];
    writing = {
      practices: current(book.get(practicesKey)).items.filter((item): item is Practice => item.kind === 'practice'),
      sessions: pages[0].items.filter((item): item is Entry => item.kind === 'entry'),
      week, pledge: pages[1].items.find((item): item is Commitment => item.kind === 'week'),
      versions: id => pages.flatMap(page => page.copies ?? []).filter(item => item.id === id),
      // Only to name the wish a practice belongs to. Not part of what is shared.
      wishes: await accessBucket(owner).then(state => currentList(state).wishes, () => undefined),
    };
    record = {
      practices: personalValue('practices', undefined, current(book.get(practicesKey))),
      day: personalValue('practice_day', date, current(book.get(personalKey('practice_day', date)))),
      week: personalValue('practice_week', week, current(book.get(personalKey('practice_week', week)))),
    };
  }
  if (area === freeNotes) {
    // What is still being typed belongs to the note as well.
    await flushWriters(owner);
    const book = await accessNotes(owner);
    record = { ...notesAttachment(liveNotes(book), request), unreadable: notesProtection(owner)?.size || undefined };
  }
  if (area === '피부') {
    const book = await accessSkin(owner);
    const document = fileOf(book)?.document, checks = checksOf(book, date);
    if (document) return { area, date, ...skinAttachment(document, owner, checks), writing: { skin: { document, checks } } };
    record = { checks };
  }
  if (area === '운동') {
    const book = await accessWorkouts(owner);
    // Only to tell seconds from repetitions on a card.
    const programs = await accessPrograms(owner).catch(() => undefined);
    return workoutAttachment(book, owner, date, zone, dayStart, previousRoutines(book.get(routinesKey), recoveryRow(owner, workoutBackupKey)), programs);
  }
  return { area, date, record, writing };
}
