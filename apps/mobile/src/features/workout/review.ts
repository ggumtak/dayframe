import type { Block } from './model.ts';
import { members, performed } from './rounds.ts';

export type Issue = {
  exerciseId: string; name: string; missing: number; unfinished: number;
  first: { id: string; index: number; done: boolean };
  /** What is missing. Without it, the repetitions. */
  field?: 'kg';
};

// Only at finish. Group by card identity (names may repeat) and return to
// the first problem in the same interleaved order as the live next button.
export function finishIssues(blocks: Block[], warmups?: ReadonlySet<string>) {
  const issues: Issue[] = [];
  for (const group of blocks) {
    const turns = members(group);
    const found = new Map<string, Issue>();
    const order = new Map<string, number>();
    turns.forEach((turn, member) => turn.sets.forEach((set, round) => {
      if (set.done ? set.reps !== '' : warmups?.has(set.id)) return;
      const exercise = performed(turn, round);
      let issue = found.get(exercise.id);
      if (!issue) {
        issue = { name: exercise.name, exerciseId: exercise.id, missing: 0, unfinished: 0,
          first: { id: set.id, index: exercise === turn ? round : exercise.sets.indexOf(set), done: set.done } };
        found.set(exercise.id, issue);
        order.set(exercise.id, round * turns.length + member);
      }
      if (set.done) issue.missing++;
      else issue.unfinished++;
    }));
    for (const row of [...found.values()].sort((a, b) => order.get(a.exerciseId)! - order.get(b.exerciseId)!)) issues.push(row);
  }
  return issues;
}
