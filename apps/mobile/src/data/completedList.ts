import type { TaskKind } from '../features/tasks/taskKind.ts';
import type { Task } from '../lib/shared.ts';
import { refusedRead } from '../lib/tableRows.ts';

export interface CompletedReads {
  /** Every finished task, by position and id. */
  all: () => Promise<Task[]>;
  /** What changed at or after `since`, finished or not, or undefined when that is too much to be worth it. */
  changed: (since: string) => Promise<Task[] | undefined>;
  /** The finished tasks from place `offset` on in the order of `all`, two at most. */
  from: (offset: number) => Promise<Pick<Task, 'id'>[]>;
}

/** A row is stamped when it is written and seen when that write is over, so look a little further back. */
const OVERLAP_MS = 5 * 60_000;
/** From time to time everything is read again. A changed kind leaves no stamp on the task itself. */
const WHOLE_AGAIN_MS = 6 * 3_600_000;

const inOrder = (a: Task, b: Task) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const latest = (rows: readonly Task[], from: string) =>
  rows.reduce((last, row) => (Date.parse(row.updated_at) > Date.parse(last) ? row.updated_at : last), from);

/**
 * The finished tasks of an account: all of them once, then only what changed. Years of them took a hundred requests after
 * every check-off. Whenever the result is not provably the server's own list, everything is read again.
 */
export function createCompletedList(reads: CompletedReads, now = Date.now) {
  let base: { owner: string; rows: Task[]; stamp: string; at: number } | undefined;
  let turn = 0;

  async function catchUp(known: NonNullable<typeof base>) {
    const changed = await reads.changed(new Date(Date.parse(known.stamp) - OVERLAP_MS).toISOString());
    if (!changed) return;
    const old = new Map(known.rows.map(row => [row.id, row]));
    const news = changed.filter(row => {
      const before = old.get(row.id);
      return before?.updated_at !== row.updated_at || before.kind !== row.kind;
    });
    let rows = known.rows;
    if (news.some(row => row.completed_at || old.has(row.id))) {
      const touched = new Set(news.map(row => row.id));
      rows = [...rows.filter(row => !touched.has(row.id)), ...news.filter(row => row.completed_at)].sort(inOrder);
    }
    // Deleted rows leave no trace. The last row still being in its place, with none behind it, proves none is missing.
    const end = await reads.from(Math.max(0, rows.length - 1));
    if (end.length !== Math.min(1, rows.length) || end[0]?.id !== rows.at(-1)?.id) return;
    return { ...known, rows, stamp: latest(changed, known.stamp) };
  }

  return {
    /** `fresh` when the app holds no list, such as after a sign-out: then nothing of before is used. */
    async read(owner: string, fresh = false): Promise<Task[]> {
      const mine = ++turn;
      const known = !fresh && base?.owner === owner && now() - base.at < WHOLE_AGAIN_MS ? base : undefined;
      // Refused, not merely unreachable: the whole list may still come, by its other way.
      let next = known && await catchUp(known).catch(error => { if (!refusedRead(error)) throw error; return undefined; });
      if (!next) {
        const at = now(), rows = await reads.all();
        next = { owner, rows, stamp: latest(rows, new Date(0).toISOString()), at };
      }
      // Forgotten, or read again, meanwhile: this one is still an answer, only not one to build on.
      if (mine === turn) base = next;
      return next.rows;
    },
    /** The next read takes everything. */
    forget() { turn++; base = undefined; },
    /** `checks` are all tasks marked 체크만 now. A finished one known here as something else was changed on another device. */
    matchKinds(checks: ReadonlySet<string>) {
      if (base?.rows.some(row => (row.kind === 'check') !== checks.has(row.id))) this.forget();
    },
    /** A kind confirmed by its own write. A read under way may hold the old one, so it is not built on. */
    setKind(id: string, kind: TaskKind | undefined) {
      turn++;
      if (base) base = { ...base, rows: base.rows.map(row => (row.id === id && row.kind !== kind ? { ...row, kind } : row)) };
    },
  };
}
