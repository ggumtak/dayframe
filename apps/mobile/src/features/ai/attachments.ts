import { currentList } from '../bucket/state';
import { weekSaturdayFor, parsePlainDate } from '../diary/model';
import { weeklyMemos } from '../diary/store';
import { weekOf } from '../growth/journal';
import { current } from '../growth/state';
import { practicesKey } from '../growth/model';
import type { StartOfWeek } from '../settings/prefs';
import { checksOf, fileOf } from '../skin/state';
import { accessBucket, accessGrowth, accessSkin, accessWorkouts, recoveryRow } from '../sync/storage';
import { history, routines } from '../workout/state';
import { personalKey, personalValue } from '../../../../../packages/shared/personalRecords';
import type { Workspace } from './workspaceCommands';

export const attachments = ['주간 메모', '버킷리스트', '성장', '피부', '운동'] as const;
export type Attachment = typeof attachments[number];

export async function loadAttachment(owner: string, area: Attachment, date: string, start: StartOfWeek): Promise<Workspace['attachment']> {
  let record: unknown;
  if (area === '주간 메모') {
    const week = weekSaturdayFor(parsePlainDate(date)!).toString();
    const prior = weeklyMemos.get()[week];
    const row = recoveryRow(owner, personalKey('weekly_memo', week));
    return { area, date: week, record: personalValue('weekly_memo', week, prior), revision: row?.revision ?? 0, prior };
  }
  if (area === '버킷리스트') record = personalValue('bucket', undefined, currentList(await accessBucket(owner)));
  if (area === '성장') {
    const book = await accessGrowth(owner);
    const week = weekOf(date, start);
    record = {
      practices: personalValue('practices', undefined, current(book.get(practicesKey))),
      day: personalValue('practice_day', date, current(book.get(personalKey('practice_day', date)))),
      week: personalValue('practice_week', week, current(book.get(personalKey('practice_week', week)))),
    };
  }
  if (area === '피부') {
    const book = await accessSkin(owner);
    record = { document: fileOf(book)?.document, checks: checksOf(book, date) };
  }
  if (area === '운동') {
    const book = await accessWorkouts(owner);
    record = { routines: routines(book), recent: history(book).slice(0, 3) };
  }
  return { area, date, record };
}
