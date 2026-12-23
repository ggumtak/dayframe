import { keys } from '../../data/keys.ts';
import { mutationTargetsTask, type PendingMutationLike } from '../../data/optimistic.ts';
import type { Receipt } from './settlement.ts';

function writeId(variables: unknown) {
  if (typeof variables === 'string') return variables;
  const v = variables as { id?: string; habitId?: string } | undefined;
  return v?.habitId ?? v?.id;
}

export function conflicts(r: Receipt, write: PendingMutationLike) {
  const { mutationKey: key, variables, status } = write;
  if (status !== 'pending' || key?.[0] !== 'write') return false;
  if (key[1] === 'focus') return writeId(variables) === r.id;
  const t = r.spec.target;
  if (t?.kind === 'task') return mutationTargetsTask(write, t.id);
  return t?.kind === 'habit' && key[1] === 'habit' && writeId(variables) === t.id &&
    (key[2] !== 'log' || (variables as { date: string }).date === r.spec.date);
}

// Shared lists can contain another row's optimistic edit. Mark them stale without
// refetching over that edit. Its own onSettled invalidation will reload the list.
export function refreshPlan(r: Receipt, writes: PendingMutationLike[]) {
  const pending = writes.filter(w => w.status === 'pending' && w.mutationKey?.[0] === 'write');
  const busy = (kind: string) => pending.some(w => w.mutationKey?.[1] === kind);
  const plan: { queryKey: readonly string[]; defer: boolean }[] = [{ queryKey: keys.focus, defer: busy('focus') }];
  const t = r.spec.target;
  if (r.outcome === 'save' || !t) return plan;
  if (t.kind === 'task') {
    const cascade = pending.some(w => ['section', 'project'].includes(String(w.mutationKey?.[1])) && w.mutationKey?.[2] === 'delete');
    plan.push({ queryKey: ['tasks'], defer: busy('task') || cascade });
  } else {
    const defer = pending.some(w => w.mutationKey?.[1] === 'habit' && writeId(w.variables) === t.id);
    plan.push({ queryKey: keys.habitLogs(t.id), defer }, { queryKey: keys.habitStats(t.id), defer });
  }
  return plan;
}
