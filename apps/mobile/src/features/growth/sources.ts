import type { QueryClient } from '@tanstack/react-query';

import { availableHistory, historyFrom } from '../../data/habitHistory.ts';
import { keys, writes } from '../../data/keys.ts';
import { logicalDateForInstant } from '../../lib/dayMath.ts';
import type { FocusSession, HabitLog } from '../../lib/shared.ts';
import { MIN_RECORD_SECONDS } from '../focus/model.ts';

import { inWeek, type Journal, journal, linkKey, resumeFrom } from './journal.ts';
import { type Entry, type Link, keyOf } from './model.ts';
import { type Book, current, update } from './state.ts';

type Source = Pick<Link, 'kind' | 'id'>;
export function linked(log: Journal, target: Source, day: string) {
  const key = linkKey(target);
  const planned = target.kind === 'task' && log.scheduled.get(target.id);
  const promise = (planned && inWeek(day, planned.week) ? planned : undefined)
    ?? log.promises.get(key)?.find(w => inWeek(day, w.week));
  const practice = promise && log.byId.get(promise.practiceId);
  if (promise && practice && !practice.state) {
    const since = planned ? promise.createdAt : promise.link?.since ?? promise.createdAt;
    return { practice, since: Math.max(since, practice.resumedAt ?? 0) };
  }
  const match = log.links.get(key);
  if (match) return { ...match, since: Math.max(match.since, match.practice.resumedAt ?? 0) };
}

export function listens(log: Journal) {
  return log.linkedKeys.size > 0 || log.reserved;
}

// Query's structural sharing keeps the observer asleep for unrelated starts,
// finishes and ordinary running timers. A pending reservation also matches by ID.
export function sessionSelector(log: Journal) {
  return (sessions: FocusSession[]) => sessions.filter(session => {
    if (session.status === 'running') return false;
    const existing = log.focus.get(session.id);
    if (existing) return !!existing.pending;
    if (session.status !== 'completed') return false;
    return session.task_id ? log.linkedKeys.has('task:' + session.task_id)
      : !!session.habit_id && log.linkedKeys.has('habit:' + session.habit_id);
  });
}

export function sourceRow(log: Journal, day: string, source?: Source | null, focusId?: string) {
  const session = focusId && !log.deleted.has('f:' + focusId) ? log.focus.get(focusId) : undefined;
  if (session && !session.pending && session.day !== day && !source) return;
  const practice = session ? log.byId.get(session.practiceId) : source ? linked(log, source, day)?.practice : undefined;
  if (!practice || practice.state) return;
  const rows = log.byPractice.get(practice.id);
  const entry = session ?? (source?.kind === 'habit' ? rows?.find(e => e.habitId === source.id && e.day === day) : undefined);
  const next = rows && resumeFrom(log, rows)?.next;
  const plan = source?.kind === 'task' ? log.scheduled.get(source.id) : undefined;
  return { practice, entry: entry?.pending ? undefined : entry, next: plan?.text || next };
}

export type History = { logs: readonly HabitLog[]; covers: (day: string, createdAt: number) => boolean };

// useQueries' combined result structurally shares its own arrays. Its identity
// needn't match the array which actually received the history coverage proof.
// The observer is a wake-up signal only. Read that proof from the cache.
export function checkedHistory(client: QueryClient, id: string): History | undefined {
  const state = client.getQueryState<HabitLog[]>(keys.habitLogs(id));
  if (!state?.data || !historyFrom(state.data)) return;
  const edited = new Set<string>();
  for (const m of client.getMutationCache().findAll({ mutationKey: writes.setHabitLog, status: 'pending' })) {
    const v = m.state.variables as { habitId: string; date: string } | undefined;
    if (v?.habitId === id) edited.add(v.date);
  }
  return {
    logs: state.data,
    // A stale snapshot alone must never withdraw newer evidence from another device.
    covers: (day, createdAt) => edited.has(day)
      ? !!availableHistory(state, day)
      : state.dataUpdatedAt >= createdAt && !!availableHistory(state, day, true),
  };
}
export type Sources = {
  sessions: readonly FocusSession[];
  histories: ReadonlyMap<string, History>;
  zone: string;
  start: number;
  now: number;
};

// Consume already recorded facts only. Source IDs make replay, restarts and the two
// possible orders of a matching check-in and timer equivalent.
export function collect(book: Book, data: Sources, log = journal(book)) {
  if (!listens(log)) return book;
  let next = book;
  for (const session of data.sessions) {
    const existing = log.focus.get(session.id);
    if (session.status === 'running' || (existing && !existing.pending)) continue;
    const id = 'f:' + session.id;
    if (log.deleted.has(id)) continue;
    if (session.status === 'cancelled') {
      if (existing) next = update(next, existing, undefined);
      continue;
    }
    if (session.status !== 'completed' || !session.ended_at) continue;
    const source: Source | undefined = session.task_id ? { kind: 'task', id: session.task_id }
      : session.habit_id ? { kind: 'habit', id: session.habit_id } : undefined;
    // Do no timezone work for ordinary sessions, even with a long linked history.
    if (!existing && (!source || !log.linkedKeys.has(linkKey(source)))) continue;
    const day = existing?.day ?? logicalDateForInstant(session.started_at, data.zone, data.start)?.toString();
    if (!day) continue;
    const start = Date.parse(session.started_at);
    const end = Date.parse(session.ended_at);
    const seconds = Math.floor((end - start) / 1000);
    if (!Number.isFinite(seconds) || seconds < MIN_RECORD_SECONDS || seconds > 86400) continue;
    const match = !existing && source ? linked(log, source, day) : undefined;
    const practiceId = existing?.practiceId ?? (match && start >= match.since ? match.practice.id : undefined);
    if (!practiceId || !log.byId.has(practiceId)) continue;
    const record: Entry = { id, kind: 'entry', practiceId, day, seconds, focusId: session.id,
      createdAt: start, updatedAt: end, ...(session.habit_id ? { habitId: session.habit_id } : {}) };
    if (!next.get(keyOf(record))?.blocked?.includes(id)) next = update(next, existing, record);
  }

  for (const [habitId, history] of data.histories) {
    const recorded = new Set<string>();
    for (const value of history.logs) {
      const day = value.log_date;
      if (value.status !== 'completed' || value.count < 1) continue;
      recorded.add(day);
      const id = 'h:' + habitId + ':' + day;
      const createdAt = Date.parse(value.created_at);
      const match = linked(log, { kind: 'habit', id: habitId }, day);
      if (!match || !Number.isFinite(createdAt) || createdAt < match.since || log.deleted.has(id)) continue;
      const entry: Entry = { kind: 'entry', id, habitId, day, practiceId: match.practice.id, createdAt, updatedAt: createdAt };
      const row = next.get(keyOf(entry));
      const before = current(row).items.find(item => item.id === id);
      if (row?.blocked?.includes(id)) continue;
      if (!before) next = update(next, undefined, entry);
      else if (before.kind === 'entry' && before.withdrawn && history.covers(day, before.updatedAt)) {
        next = update(next, before, { ...before, withdrawn: false, updatedAt: data.now });
      }
    }
    // Undoing a check must remove its automatic evidence, never the owner's own writing.
    for (const row of book.values()) for (const v of current(row).items) {
      if (v.kind !== 'entry' || v.habitId !== habitId || v.focusId || v.withdrawn || recorded.has(v.day)) continue;
      if (history.covers(v.day, v.createdAt) && linked(log, { kind: 'habit', id: habitId }, v.day)?.practice.id === v.practiceId) {
        next = update(next, v, { ...v, withdrawn: true, updatedAt: data.now });
      }
    }
  }
  return next;
}
