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
 * The chosen 피부 and 운동 changes, each side saved as one change. The actions that were saved come back, with an undo
 * for each thing changed; a side where anything changed since the request is left as it is.
 */
export async function applyRecordEdits(actions: readonly CommandAction[], owner: string | undefined) {
  const saved = new Set<CommandAction>(), undo: (() => Promise<void>)[] = [];
  const side = async <Op, Book>(is: (op: object) => op is Op & object, access: (owner: string, change: (book: Book) => Book) => Promise<Book>,
    apply: (book: Book, owner: string, edits: Op[]) => { book: Book; undo: ((now: Book) => Book)[] }) => {
    const own = actions.filter(({ operation }) => operation && is(operation) && operation.kind !== 'restore_workout_routines');
    if (!own.length || !owner) return;
    try {
      let back: ((now: Book) => Book)[] = [];
      await access(owner, book => {
        mine(owner);
        const result = apply(book, owner, own.map(({ operation }) => operation as unknown as Op));
        back = result.undo;
        return result.book;
      });
      own.forEach(action => saved.add(action));
      undo.push(...back.map(step => async () => { await access(owner, book => { mine(owner); return step(book); }); }));
    } catch { /* Not in `saved`: the caller says that the target changed. */ }
  };
  await side<SkinEdit, Parameters<typeof applySkin>[0]>(isSkinEdit, accessSkin, applySkin);
  await side<RoutineEdit, Parameters<typeof applyRoutines>[0]>(isRoutineEdit, accessWorkouts, applyRoutines);
  return { saved, undo };
}
export const isRecordEdit = (op: object) => isSkinEdit(op) || isRoutineEdit(op);

/** The server keeps the present routines as the previous version, so this needs a connection. */
export async function restoreRoutines(owner: string, { revision, page }: Previous): Promise<'saved' | 'stale' | 'unknown'> {
  const stored = () => workoutSnapshot(owner)?.get(routinesKey), row = stored();
  if (claimedAccountId() !== owner || !row || row.pending || row.revision !== revision) return 'stale';
  let answered: boolean | undefined;
  try { answered = await accountRpc<number>(owner, 'dayframe_save_workout_routines', { expected: revision, page }) === revision + 1; }
  catch (error) {
    // 409: the server compared the revisions and saved nothing. Any other failure may still be followed by the save.
    if (error instanceof Error && error.message.endsWith('(409)')) answered = false;
  }
  const pulled = await refreshAccount(owner).then(() => true, () => false);
  if (answered) return 'saved';
  if (answered === false) return 'stale';
  return pulled && same(stored()?.base, page) ? 'saved' : 'unknown';
}
