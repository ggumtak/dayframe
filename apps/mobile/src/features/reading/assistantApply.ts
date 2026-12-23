import { claimedAccountId } from '@/data/client';
import { recordCopy } from '@/features/ai/recordCopy';
import type { CommandAction } from '@/features/ai/schemas';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import { readingBatch, returnBooks } from './assistant';
import * as c from './copy';
import { newStamp, persistReading } from './useReading';

// Only the explicit preview-confirmation path can reach this function.
export async function applyReadingSelection(actions: CommandAction[], owner: string | undefined, today: string) {
  const edits = actions.flatMap(({ operation }) => operation && 'reading' in operation ? [operation] : []);
  if (!owner || claimedAccountId() !== owner) return false;
  if (!edits.length || edits.length !== actions.length) {
    showToast(c.selectReadingOnly, { why: 'blocked' });
    return false;
  }
  // The card of a removed book promises an undo, which returns that book and nothing else.
  const removes = edits.filter(op => op.kind === 'remove_reading_book').length;
  if (removes && removes !== edits.length) {
    showToast(recordCopy.undoSplit, { why: 'blocked' });
    return false;
  }
  let batch;
  try {
    batch = readingBatch(owner, edits, newStamp(today), uuid, Date.now());
  } catch {
    showToast(edits[0].reading.view.day === today && edits[0].reading.owner === owner
      ? c.selectReadingOnly : c.refreshReading, { why: 'blocked' });
    return false;
  }
  try {
    const celebrated = !!await persistReading(owner, today, batch.writes, batch.guard, batch.notes);
    if (claimedAccountId() !== owner) return false;
    if (removes) {
      showToast(c.readingSaved, { actionLabel: '실행 취소', onAction: () => {
        const day = logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();
        void (async () => {
          if (claimedAccountId() !== owner) throw new Error('Account changed');
          await persistReading(owner, day, returnBooks(batch.writes, newStamp(day)));
        })().catch(() => showToast(c.removeUndoFailed, { tone: 'error' }));
      } });
    } else if (!celebrated) showToast(c.readingSaved, { why: 'unseen' });
    return true;
  } catch {
    if (claimedAccountId() === owner) showToast(c.refreshReading, { tone: 'error' });
    return false;
  }
}
