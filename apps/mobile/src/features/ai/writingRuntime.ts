import { claimedAccountId } from '@/data/client';
import type { BucketWish } from '@/features/bucket/list';
import { type BucketState, currentList, editList } from '@/features/bucket/state';
import { getMistakeStore, restoreMistakeChange, saveMistakeTask, saveWeeklyCommitment } from '@/features/diary/store';
import { savePractice } from '@/features/growth/journal';
import { addDays, type Item, keyOf, practicesKey, weeksKey } from '@/features/growth/model';
import { type Book, Changed, current, update } from '@/features/growth/state';
import { activeResolution } from '@/features/insights/model';
import { insights, removeInsight, resolutionLines, resolutionSelection, saveLine, setResolution } from '@/features/insights/store';
import { checksOf, toggle } from '@/features/skin/state';
import { accessBucket, accessGrowth, accessSkin } from '@/features/sync/storage';
import { same } from '@/features/sync/records';

import { dayLines } from '../../../../../packages/shared/resolutionLines';

import { lineAbout, type WritingOperation } from './writingCommands';

type Undo = () => unknown;
const wishes = (change: (rows: BucketWish[]) => BucketWish[]) => (state: BucketState) => {
  const list = currentList(state);
  return editList(state, { ...list, wishes: change(list.wishes) });
};
function wishAt(rows: readonly BucketWish[], wish: BucketWish) {
  const index = rows.findIndex(row => row.id === wish.id);
  if (index < 0 || !same(rows[index], wish)) throw new Changed();
  return index;
}

/** A week kept from another first day holds its pledge too: one pledge covers a day. */
function weekIsFree(book: Book, week: string) {
  for (let shift = -6; shift <= 6; shift++) if (current(book.get(weeksKey + '/' + addDays(week, shift))).items.length) return false;
  return true;
}

/** A habit or task feeds one 연습 at a time. Another one may have taken it since the card was made. */
function linkIsFree(book: Book, before: Item | undefined, after: Item) {
  if (after.kind === 'entry' || !after.link || (after.kind === 'practice' && after.state)) return true;
  const { link } = after, own = after.kind === 'practice' ? after.id : after.practiceId;
  const kept = before?.kind === after.kind && before.link?.kind === link.kind && before.link.id === link.id;
  return kept || !current(book.get(practicesKey)).items.some(item => item.kind === 'practice' && item.id !== own && !item.state
    && item.link?.kind === link.kind && item.link.id === link.id);
}

/**
 * Applies one approved change to the item it was previewed on. Returns its 실행 취소, `permanent` when there is none, and
 * null when the item changed since. Throws when the record could not be read or kept.
 */
export async function applyWriting(owner: string, op: WritingOperation, today: string): Promise<Undo | 'permanent' | null> {
  if (claimedAccountId() !== owner) return null;
  // 실행 취소 comes later, maybe on another account.
  const mine = (undo: Undo): Undo => () => { if (claimedAccountId() !== owner) throw new Changed(); return undo(); };
  switch (op.kind) {
    case 'capture_insight': {
      const { item } = op;
      if ((await insights.getWhenReady()).some(row => row.id === item.id) || claimedAccountId() !== owner) return null;
      await insights.commit(list => [...list, item]);
      return mine(() => {
        // Changed since it was added: an undo would take that writing along.
        if (!insights.get().includes(item)) throw new Changed();
        removeInsight(item.id);
      });
    }
    case 'set_resolution_line':
    case 'delete_resolution_line': {
      const { before, writing } = op;
      const [map, list, selection] = await Promise.all([resolutionLines.getWhenReady(), insights.getWhenReady(), resolutionSelection.getWhenReady()]);
      if (op.date > today || claimedAccountId() !== owner) return null;
      // Another 다짐 by now, by its ID or by its words, or none: neither a new line nor a change may land there.
      if (!op.about || !same(lineAbout(list, writing.resolutionId), op.about)) return null;
      const rows = dayLines(map[op.date]);
      // The very line of the card. A new one only on a day still empty, and for the 다짐 that still stands.
      if (before ? !rows.some(row => same(row.ids, before.ids)) : rows.length || activeResolution(list, selection)?.id !== writing.resolutionId) return null;
      const undo = await saveLine(op.date, before ?? null, writing);
      return mine(async () => { if (!await undo()) throw new Changed(); });
    }
    case 'choose_resolution':
    case 'clear_resolution': {
      if (!setResolution(op.id, op.expected)) return null;
      const chosen = resolutionSelection.get();
      return mine(() => { if (!setResolution(op.expected?.id ?? null, chosen)) throw new Changed(); });
    }
    case 'set_week_commitment':
    case 'link_mistake_task': {
      const before = getMistakeStore();
      if (op.kind === 'set_week_commitment') {
        if ((before.reviews[op.week]?.weeklyCommitment ?? '') !== op.before) return null;
        saveWeeklyCommitment(op.week, op.text);
      } else saveMistakeTask(op.id, op.task, op.before);
      const after = getMistakeStore();
      return after === before ? null : mine(() => restoreMistakeChange(before, after));
    }
    case 'add_wish': {
      const wish = { ...op.wish, done: false };
      await accessBucket(owner, state => {
        const list = currentList(state);
        if (list.deletedIds.includes(wish.id) || list.wishes.some(row => row.id === wish.id || row.title === wish.title)) throw new Changed();
        return editList(state, { ...list, wishes: [wish, ...list.wishes] });
      });
      return mine(() => removeWish(owner, wish));
    }
    case 'update_wish': {
      const swap = (from: BucketWish, to: BucketWish) => accessBucket(owner, wishes(rows => {
        const index = wishAt(rows, from);
        return rows.map((row, at) => at === index ? to : row);
      }));
      await swap(op.before, op.after);
      return mine(() => swap(op.after, op.before));
    }
    case 'delete_wish':
      await removeWish(owner, op.before);
      return 'permanent';
    case 'reorder_wishes': {
      let old: string[] = [];
      const first = (ids: string[]) => accessBucket(owner, wishes(rows => {
        const lead = ids.flatMap(id => rows.find(row => row.id === id) ?? []);
        old = rows.map(row => row.id);
        return [...lead, ...rows.filter(row => !ids.includes(row.id))];
      }));
      await first(op.ids);
      const before = old;
      return mine(() => first(before));
    }
    case 'add_practice':
    case 'update_practice':
    case 'log_practice':
    case 'update_practice_log':
    case 'set_practice_pledge': {
      const { before, after } = op;
      let pinned: Item | undefined;
      await accessGrowth(owner, book => {
        if (!linkIsFree(book, before, after)) throw new Changed();
        if (after.kind === 'practice') {
          pinned = after.pinned ? current(book.get(practicesKey)).items.find(item => item.kind === 'practice' && item.pinned && item.id !== after.id) : undefined;
          return savePractice(book, before?.kind === 'practice' ? before : undefined, after);
        }
        if (after.kind === 'week' && !before && !weekIsFree(book, after.week)) throw new Changed();
        return update(book, before, after);
      });
      return mine(() => accessGrowth(owner, book => {
        const back = (item: Item): Item => ({ ...item, updatedAt: Math.max(Date.now(), after.updatedAt + 1) });
        if (before && !linkIsFree(book, after, before)) throw new Changed();
        const next = update(book, after, before && back(before));
        const other = pinned && current(next.get(practicesKey)).items.find(item => item.id === pinned!.id);
        return pinned && other?.kind === 'practice' && !other.pinned ? update(next, other, back({ ...other, pinned: true })) : next;
      }));
    }
    case 'delete_practice_log':
    case 'delete_practice_pledge':
      await accessGrowth(owner, book => {
        // Deleting takes every version along, so only the ones the card spoke of may be there.
        const other = current(book.get(keyOf(op.before))).copies?.filter(item => item.id === op.before.id) ?? [];
        if (!same(other, [...op.other])) throw new Changed();
        return update(book, op.before, undefined);
      });
      return 'permanent';
    case 'check_skin': {
      if (op.date !== today) return null;
      const put = (on: boolean) => accessSkin(owner, book => {
        const checks = checksOf(book, op.date);
        return (op.step ? checks.checked.includes(op.step) : checks.exercise) === on ? book : toggle(book, op.date, op.step);
      });
      await put(op.checked);
      return mine(() => put(!op.checked));
    }
  }
}

const removeWish = (owner: string, wish: BucketWish) => accessBucket(owner, state => {
  const list = currentList(state), index = wishAt(list.wishes, wish);
  return editList(state, { ...list, wishes: list.wishes.filter((_, at) => at !== index), deletedIds: [...list.deletedIds, wish.id] });
});
