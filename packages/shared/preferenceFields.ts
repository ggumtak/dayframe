// Only allow listed preferences through the sync boundary. Session state, private entries,
// notification permissions, secrets and device paths never enter the account payload.
import { DEFAULT_PERSONAL_PREFS } from './prefs.ts';

const groups: Record<string, readonly string[]> = {
  'dayframe-personal-prefs-v1': Object.keys(DEFAULT_PERSONAL_PREFS),
  'dayframe-tab-bar-v1': ['order', 'hidden', 'growthHidden', 'skinHidden', 'workoutHidden'],
  'dayframe-focus-prefs': ['mode', 'focusMinutes', 'timerMinutes', 'shortBreakMinutes', 'longBreakMinutes', 'roundsBeforeLongBreak', 'autoNextFocus'],
  'dayframe-reminder-settings': ['enabled', 'leadMinutes', 'allDayHour', 'briefingHour'],
  'dayframe-ai-prefs-v1': ['dayStart', 'dayEnd', 'model'],
};
const singles = [
  'theme', 'accent', 'haptics-enabled', 'today-view', 'today-sort', 'today-group', 'today-done',
  'upcoming-view', 'list-scope', 'list-sort', 'list-done-window', 'matrix-scope', 'matrix-collapsed', 'diary-section',
  'diary-observed-from', 'workout-rest',
].map((name) => 'dayframe-' + name);
export const preferenceKeys = [...Object.keys(groups), ...singles];
export type Fields = Record<string, string>;
export interface PreferenceState { values: Fields; pending: Fields; revisions: Fields; migrating: boolean }
const prefix = (key: string) => 'df1_' + key.slice('dayframe-'.length).replaceAll('-', '_');
const allowed = new Set(preferenceKeys.flatMap((key) => groups[key]
  ? groups[key].map((field) => prefix(key) + '_' + field) : [prefix(key)]));

export function safeFields(input: unknown): Fields {
  if (!input || typeof input !== 'object') return {};
  return Object.fromEntries(Object.entries(input).filter(([key, value]) =>
    allowed.has(key) && typeof value === 'string' && value.length <= 4096));
}

export function splitPreference(key: string, raw: string): Fields {
  if (!preferenceKeys.includes(key)) return {};
  const fields = groups[key];
  if (!fields) return safeFields({ [prefix(key)]: raw });
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const pairs = fields.filter((field) => Object.hasOwn(parsed, field))
      .map((field) => [prefix(key) + '_' + field, JSON.stringify(parsed[field])]);
    return safeFields(Object.fromEntries(pairs));
  } catch { return {}; }
}

export function joinPreference(key: string, values: Fields): string | null {
  const fields = groups[key];
  if (!fields) return values[prefix(key)] ?? null;
  const parts: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = values[prefix(key) + '_' + field];
    if (raw !== undefined) {
      try { parts[field] = JSON.parse(raw); } catch { /* Ignore a malformed remote field. */ }
    }
  }
  return Object.keys(parts).length ? JSON.stringify(parts) : null;
}

// The metadata service merges top-level fields but two simultaneous requests may each see
// the older row. Keep the last confirmed revision per field so either device can repair it on its next pull.
// The counter uses observed revisions, independent of the phones' wall clocks. A nonce breaks ties.
const revisionPrefix = /^([0-9a-f]{8}:[0-9a-f]{8})\|/;
const emptyRevision = '00000000:00000000';
export function decodeRemote(encoded: Fields) {
  const values: Fields = {}, revisions: Fields = {};
  for (const [key, value] of Object.entries(encoded)) {
    const revision = revisionPrefix.exec(value);
    if (!revision) continue;
    values[key] = value.slice(revision[0].length);
    revisions[key] = revision[1];
  }
  return { values, revisions };
}

export function preferencePatch(state: PreferenceState, remote: Fields, nonce: string): Fields {
  const { revisions } = decodeRemote(remote);
  const patch: Fields = {};
  for (const [key, value] of Object.entries(state.values)) {
    const local = state.revisions[key] ?? emptyRevision;
    const server = revisions[key] ?? emptyRevision;
    if (Object.hasOwn(state.pending, key) || (state.migrating && !remote[key])) {
      const latest = local > server ? local : server;
      const counter = (parseInt(latest.slice(0, 8), 16) + 1).toString(16).padStart(8, '0');
      patch[key] = counter + ':' + nonce + '|' + value;
    } else if (local > server) {
      patch[key] = local + '|' + value;
    }
  }
  return patch;
}

export function acceptPreferences(state: PreferenceState, remote: Fields, sent: Fields): PreferenceState {
  const { values, revisions } = decodeRemote(remote);
  const pending = { ...state.pending };
  for (const [key, revision] of Object.entries(state.revisions)) {
    if (revision > (revisions[key] ?? emptyRevision)) {
      revisions[key] = revision;
      values[key] = state.values[key];
    }
  }
  for (const [key, value] of Object.entries(pending)) {
    if (sent[key] === remote[key] && sent[key] !== undefined && values[key] === value) delete pending[key];
  }
  return { values: { ...values, ...pending }, revisions, pending, migrating: false };
}
