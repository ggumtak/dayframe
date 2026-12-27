import type { QueryClient } from '@tanstack/react-query';

import type { HabitLog, HabitLogStatus } from '../lib/shared.ts';
import { writes } from './keys.ts';

/** What a waiting write of one day keeps beside its value. All of it travels with the write queue. */
export interface TakeBackMarks {
  /** The day before this write, as this phone showed it. Unknown when the history was not here. */
  was?: { status: HabitLogStatus; count: number } | null;
  /** It may have reached the server, so what takes it back has to be sent too. */
  sent?: true;
  /** A later write put the day back before this one was sent: neither goes out. */
  skip?: true;
}
interface DayWrite extends TakeBackMarks { habitId: string; date: string; status: HabitLogStatus | null; count: number }

/** Writes made since the app started. Of one from before, nobody knows whether it was being sent when the app closed. */
const made = new WeakSet<object>();

function waitingFor(client: QueryClient, { habitId, date }: DayWrite): DayWrite[] {
  return client.getMutationCache().findAll({ mutationKey: writes.setHabitLog, status: 'pending' })
    .map(mutation => mutation.state.variables as DayWrite)
    .filter(vars => vars.habitId === habitId && vars.date === date);
}

/** Called as a write is made, with the logs shown until then. */
export function noteDayWrite(client: QueryClient, vars: DayWrite, before: readonly HabitLog[] | undefined): void {
  for (const other of waitingFor(client, vars)) if (other !== vars && !made.has(other)) other.sent = true;
  made.add(vars);
  if (!before) return;
  const log = before.find(item => item.log_date === vars.date);
  vars.was = log ? { status: log.status, count: log.count } : null;
}

/**
 * Asked as a write is about to be sent: whether to leave it out. A check and its undo that both still wait would write
 * the day as this phone last knew it, over what another phone saved meanwhile. The writes stay in the queue and pass
 * without a request, and the day is then read from the server like after any other write.
 */
export function takenBack(client: QueryClient, vars: DayWrite): boolean {
  if (vars.skip) return true;
  if (!vars.sent && vars.was !== undefined) {
    const { was } = vars, waiting = waitingFor(client, vars), at = waiting.indexOf(vars);
    const back = at < 0 ? -1 : waiting.findLastIndex((later, index) => index > at
      && later.status === (was?.status ?? null) && (!was || later.count === was.count));
    if (back > at) {
      for (const write of waiting.slice(at, back + 1)) write.skip = true;
      return true;
    }
  }
  vars.sent = true;
  return false;
}
