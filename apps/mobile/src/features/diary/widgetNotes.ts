import { Temporal } from '@js-temporal/polyfill';

import { claimedAccountId } from '@/data/client';
import { flushRecordEditors } from '@/features/sync/storage';

import widget from '../../../modules/widget-quick-add';
import { logicalToday } from '../../lib/dayMath.ts';
import { addDiaryNote, seenDiaryNote } from './store';

// In the diary since this run began. One that Android's side could not let go of is not added again.
const added = new Set<string>();
let running: Promise<void> | null = null;
let again = false;

/**
 * Puts what the 관찰일기 widget's window saved at the end of the day it was written on. A note leaves the phone's file only
 * once the diary with it is on disk; whatever fails is tried again the next time the app is opened. Never rejects.
 */
export function takeDiaryNotes(account: string, dayStartHour: number): Promise<void> {
  // One saved meanwhile may have come after the list was read.
  if (running) again = true;
  return running ??= take(account, dayStartHour).catch(() => {}).finally(() => {
    running = null;
    if (!again) return;
    again = false;
    void takeDiaryNotes(account, dayStartHour);
  });
}

async function take(account: string, dayStartHour: number): Promise<void> {
  // Asking also gives this account what was written while nobody was signed in.
  if (!widget || claimedAccountId() !== account) return;
  for (const { id, text, at, zone, seen: before } of await widget.diaryNotes(account)) {
    if (claimedAccountId() !== account) return;
    if (!added.has(id)) {
      const day = logicalToday(zone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(at)).toString();
      // Words still being typed there come first, or this would take their place.
      flushRecordEditors();
      const seen = before ?? await seenDiaryNote(day, text);
      if (before === null) await widget.tryDiaryNote(id, seen);
      if (claimedAccountId() !== account) return;
      flushRecordEditors();
      await addDiaryNote(day, text, before).catch(() => {
        // A sync that lands meanwhile ends the wait though the note may be in. Asked again, it is added only if it is not.
        if (claimedAccountId() !== account) throw new Error('Signed out');
        return addDiaryNote(day, text, seen);
      });
      added.add(id);
    }
    await widget.dropDiaryNotes([id]);
  }
}
