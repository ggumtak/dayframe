import { claimedAccountId } from '@/data/client';
import type { CommandAction } from '@/features/ai/schemas';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import { readingBatch } from './assistant';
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
  let batch;
  try {
    batch = readingBatch(owner, edits, newStamp(today), uuid, Date.now());
  } catch {
    showToast(edits[0].reading.view.day === today && edits[0].reading.owner === owner
      ? c.selectReadingOnly : c.refreshReading, { why: 'blocked' });
    return false;
  }
  try {
    const celebrated = await persistReading(owner, today, batch.writes, batch.guard, batch.notes);
    if (claimedAccountId() !== owner) return false;
    if (!celebrated) showToast(c.readingSaved, { why: 'unseen' });
    return true;
  } catch {
    if (claimedAccountId() === owner) showToast(c.refreshReading, { tone: 'error' });
    return false;
  }
}
