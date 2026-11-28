import type { PersistedClient } from '@tanstack/react-query-persist-client';

// Keeps the on-disk cache inside one AsyncStorage row. Android reads a row through a ~2 MB window; a bigger row
// cannot be read back, the restore throws, and the persister then deletes the whole row, queued writes included.
// Pure (no React Native) so it can be tested with node:test.

/** Habit check-ins kept on disk; older ones are fetched again when a screen needs them. */
export const HABIT_LOG_DAYS = 120;
/** Well under Android's 2 MB window, measured in UTF-8 bytes. */
export const MAX_CACHE_BYTES = 1_400_000;

type Query = PersistedClient['clientState']['queries'][number];

/** UTF-8 length without TextEncoder (not every Hermes build has it). */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

const isHabitLogs = (query: Query) => query.queryKey[0] === 'habit-logs';

/** Drops habit check-ins older than `days` before `today` (YYYY-MM-DD). */
function capHabitLogs(query: Query, cutoff: string): Query {
  const data = query.state.data;
  if (!isHabitLogs(query) || !Array.isArray(data)) return query;
  const recent = data.filter((log: { log_date?: unknown }) => typeof log?.log_date !== 'string' || log.log_date >= cutoff);
  return recent.length === data.length ? query : { ...query, state: { ...query.state, data: recent } };
}

function dateDaysBefore(today: string, days: number): string {
  const ms = Date.parse(today + 'T00:00:00Z') - days * 86_400_000;
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '0000-00-00';
}

/**
 * The cache as text for its one storage row: habit logs capped to recent days, then, only if the row is still too
 * big, whole queries dropped (habit logs first, then the oldest). Queued writes are never dropped.
 */
export function serializePersistedClient(client: PersistedClient, today: string, maxBytes = MAX_CACHE_BYTES): string {
  const cutoff = dateDaysBefore(today, HABIT_LOG_DAYS);
  let queries = client.clientState.queries.map((query) => capHabitLogs(query, cutoff));
  const build = (): PersistedClient => ({ ...client, clientState: { ...client.clientState, queries } });
  const text = JSON.stringify(build());
  let total = utf8Bytes(text);
  if (total <= maxBytes) return text;
  const order = [...queries].sort((a, b) => Number(isHabitLogs(b)) - Number(isHabitLogs(a)) || a.state.dataUpdatedAt - b.state.dataUpdatedAt);
  const dropped = new Set<Query>();
  for (const victim of order) {
    if (total <= maxBytes) break;
    dropped.add(victim);
    total -= utf8Bytes(JSON.stringify(victim)) + 1;
  }
  queries = queries.filter((query) => !dropped.has(query));
  return JSON.stringify(build());
}
