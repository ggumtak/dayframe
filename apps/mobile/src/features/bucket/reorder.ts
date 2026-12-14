import { moveItem, resolvePendingMove } from '../../components/sortableLogic.ts';
import { accessBucket } from '../sync/storage.ts';
import { StaleWishError } from './bucket.ts';
import { currentList, editList } from './state.ts';

/** Apply just the move to the latest snapshot, preserving concurrent edits and deletions. */
export function reorderWish(owner: string, movedId: string, targetId: string) {
  return accessBucket(owner, state => {
    const list = currentList(state);
    const move = resolvePendingMove(list.wishes.map(row => row.id), movedId, targetId);
    if (!move) throw new StaleWishError();
    const wishes = moveItem(list.wishes, move.from, move.to);
    return editList(state, { ...list, wishes: [...wishes] });
  });
}
