import { claimedAccountId } from '@/data/client';
import { accountRpc, refreshAccount } from '@/features/sync/assistantSave';
import { accessSkin, accessWorkouts, workoutSnapshot } from '@/features/sync/storage';

import { routinesKey } from '../../../../../packages/shared/workout';
import { same } from '../sync/records';
import { applyRoutines, isRoutineEdit, type Previous, type RoutineEdit } from './routineEditing';
import type { CommandAction } from './schemas';
import { applySkin, type SkinEdit } from './skinEditing';

const isSkinEdit = (op: object): op is SkinEdit => 'kind' in op && op.kind === 'edit_skin_routine';
const mine = (owner: string) => { if (claimedAccountId() !== owner) throw new Error('Account changed'); };

/**
 * The chosen 피부 and 운동 changes, each side saved as one change. The actions that were saved come back, with one undo
 * per side; a side where anything changed since the request is left as it is.
 */
export async function applyRecordEdits(actions: readonly CommandAction[], owner: string | undefined) {
  const saved = new Set<CommandAction>(), undo: (() => Promise<void>)[] = [];
  const side = async <Op, Book>(is: (op: object) => op is Op & object, access: (owner: string, change: (book: Book) => Book) => Promise<Book>,
    apply: (book: Book, owner: string, edits: Op[]) => { book: Book; undo: (now: Book) => Book }) => {
    const own = actions.filter(({ operation }) => operation && is(operation) && operation.kind !== 'restore_workout_routines');
    if (!own.length || !owner) return;
    try {
      let back: ((now: Book) => Book) | undefined;
      await access(owner, book => {
        mine(owner);
        const result = apply(book, owner, own.map(({ operation }) => operation as unknown as Op));
        back = result.undo;
        return result.book;
      });
      own.forEach(action => saved.add(action));
      undo.push(async () => { await access(owner, book => { mine(owner); return back!(book); }); });
    } catch { /* Not in `saved`: the caller says that the target changed. */ }
  };
  await side<SkinEdit, Parameters<typeof applySkin>[0]>(isSkinEdit, accessSkin, applySkin);
  await side<RoutineEdit, Parameters<typeof applyRoutines>[0]>(isRoutineEdit, accessWorkouts, applyRoutines);
  return { saved, undo };
}
export const isRecordEdit = (op: object) => isSkinEdit(op) || isRoutineEdit(op);

/** The server keeps the present routines as the previous version, so this needs a connection. */
export async function restoreRoutines(owner: string, { revision, page }: Previous): Promise<'saved' | 'stale' | 'offline' | 'unknown'> {
  const stored = () => workoutSnapshot(owner)?.get(routinesKey), row = stored();
  if (claimedAccountId() !== owner || !row || row.pending || row.revision !== revision) return 'stale';
  let answered: boolean | undefined;
  try { answered = await accountRpc<number>(owner, 'dayframe_save_workout_routines', { expected: revision, page }) === revision + 1; }
  catch { /* The reply may be lost after the save. */ }
  const pulled = await refreshAccount(owner).then(() => true, () => false);
  if (answered) return 'saved';
  if (!pulled) return 'unknown';
  const now = stored();
  if (now && now.revision > revision) return same(now.base, page) ? 'saved' : 'stale';
  return answered === undefined ? 'offline' : 'stale';
}
