import { stepIndex, type StepPage } from '../../../../../packages/shared/habitSteps.ts';
import { stepCopy } from '../habitSteps/copy.ts';
import type { BackupServerData } from './format.ts';

// Follow only explicit directed migrations. Never guess from a name, nor
// choose between competing successors when restoring a dated parent log.
export function remapBackup(current: BackupServerData, incoming: BackupServerData, catalog?: StepPage): BackupServerData {
  if (!catalog) return incoming;
  const { links } = stepIndex(catalog);
  const present = new Set([...current.habits, ...incoming.habits].map(h => h.id));
  const replacement = (id: string) => {
    let next = id, result = id;
    const seen = new Set<string>();
    while (links.has(next)) {
      const successors = links.get(next)!;
      if (seen.has(next) || successors.size !== 1) throw new Error(stepCopy.multiple);
      seen.add(next);
      next = [...successors][0];
      if (present.has(next)) result = next;
    }
    return result;
  };
  const logs = new Map<string, BackupServerData['habit_logs'][number]>();
  for (const log of incoming.habit_logs) {
    const target = replacement(log.habit_id);
    const key = target + ':' + log.log_date;
    if (!logs.has(key) || target === log.habit_id) logs.set(key, { ...log, habit_id: target });
  }
  return {
    ...incoming,
    habits: incoming.habits.filter(h => h.id === replacement(h.id)),
    habit_logs: [...logs.values()],
  };
}
