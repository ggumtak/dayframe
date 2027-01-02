import { createLocalStore } from '@/lib/localStore';

import { type FocusMode, type FocusPrefs, normalizeFocusPrefs } from './prefs';

export type FocusTarget = { kind: 'task' | 'habit'; id: string } | null;

export interface TargetOverride {
  target: FocusTarget;
  linkedAt: string;
}

export interface ActiveSessionMeta {
  id: string;
  mode: FocusMode;
  prefs: FocusPrefs;
  remainingRounds?: number;
  totalRounds?: number;
  /** The rounds finished today before this one. Missing where the round after the break is not known yet. */
  done?: number;
  targetOverride?: TargetOverride;
}

export interface FocusMetaStoreState {
  active: ActiveSessionMeta | null;
  modes: Record<string, FocusMode>;
  /** Sessions left for something else before their time was up: kept as focus time, but not a finished set. */
  cut: Record<string, true>;
}

/** A task's own plan has one break length (see `nextBreak`). */
export const noLongBreak = { roundsBeforeLongBreak: 0 };
const EMPTY_META: FocusMetaStoreState = { active: null, modes: {}, cut: {} };
/** Only the day's sessions are ever asked about. */
const MAX_CUT = 100;

function isFocusMode(value: unknown): value is FocusMode {
  return value === 'pomodoro' || value === 'timer' || value === 'stopwatch';
}

function parseTargetOverride(raw: unknown): TargetOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { target?: unknown; linkedAt?: unknown };
  if (typeof candidate.linkedAt !== 'string' || !Number.isFinite(Date.parse(candidate.linkedAt))) return undefined;
  if (candidate.target === null) return { target: null, linkedAt: candidate.linkedAt };
  if (candidate.target && typeof candidate.target === 'object') {
    const t = candidate.target as { kind?: unknown; id?: unknown };
    if ((t.kind === 'task' || t.kind === 'habit') && typeof t.id === 'string' && t.id) {
      return { target: { kind: t.kind, id: t.id }, linkedAt: candidate.linkedAt };
    }
  }
  return undefined;
}

export const metaStore = createLocalStore<FocusMetaStoreState>({
  key: 'dayframe-focus-meta-v1',
  initial: EMPTY_META,
  accountScoped: true,
  parse: (raw) => {
    const parsed = JSON.parse(raw) as Partial<FocusMetaStoreState> | null;
    if (!parsed || typeof parsed !== 'object') return EMPTY_META;
    const modes: Record<string, FocusMode> = {};
    if (parsed.modes && typeof parsed.modes === 'object') {
      for (const [id, mode] of Object.entries(parsed.modes)) {
        if (isFocusMode(mode)) modes[id] = mode;
      }
    }
    const cut = Object.fromEntries(Object.entries(parsed.cut ?? {}).filter((e): e is [string, true] => e[1] === true));
    const rawActive = parsed.active;
    const targetOverride = rawActive ? parseTargetOverride(rawActive.targetOverride) : undefined;
    const remainingRounds = rawActive && typeof rawActive.remainingRounds === 'number' && Number.isFinite(rawActive.remainingRounds) && rawActive.remainingRounds >= 1
      ? Math.floor(rawActive.remainingRounds)
      : undefined;
    const totalRounds = rawActive && typeof rawActive.totalRounds === 'number' && Number.isFinite(rawActive.totalRounds) && rawActive.totalRounds >= 1
      ? Math.floor(rawActive.totalRounds)
      : undefined;
    const active: ActiveSessionMeta | null = rawActive && typeof rawActive.id === 'string' && isFocusMode(rawActive.mode)
      ? {
        id: rawActive.id,
        mode: rawActive.mode,
        prefs: { ...normalizeFocusPrefs(rawActive.prefs), ...(rawActive.prefs?.roundsBeforeLongBreak === 0 ? noLongBreak : {}) },
        ...(remainingRounds !== undefined ? { remainingRounds } : {}),
        ...(totalRounds !== undefined ? { totalRounds } : {}),
        ...(Number.isInteger(rawActive.done) ? { done: rawActive.done } : {}),
        ...(targetOverride ? { targetOverride } : {}),
      }
      : null;
    return { active, modes, cut };
  },
});

const MAX_RECORDED_MODES = 200;
export const withMode = (modes: Record<string, FocusMode>, id: string, mode: FocusMode): Record<string, FocusMode> =>
  Object.fromEntries(Object.entries({ ...modes, [id]: mode }).slice(-MAX_RECORDED_MODES));

export function markCut(id: string) {
  metaStore.set(prev => ({ ...prev, cut: Object.fromEntries([...Object.entries(prev.cut), [id, true] as const].slice(-MAX_CUT)) }));
}
