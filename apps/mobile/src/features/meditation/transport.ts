import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import { audio, type Live, type Snapshot } from '../../../modules/meditation-audio';
import { copy } from './copy';

export { audio, type Live, type Snapshot };
type Current = Snapshot & { readAt: number };
let current: Current | undefined;
let attached = '';
let reservation: { owner: string; token: string } | undefined;
let failed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());
const listen = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const snapshot = () => current;
export const useMeditation = () => useSyncExternalStore(listen, snapshot, snapshot);
/** A meditation is on right now. Unlike `occupied`, false while the journal is still opening. */
export const meditating = () => !!current?.live;
// Unknown until the first snapshot. A failed attach must not keep every other timer locked.
export const occupied = () => !!reservation || !!current?.live || (!!attached && audio.available && !current && !failed);
// Primitive selectors keep the app shell and Today from rendering on every snapshot.
const busyNow = () => !!reservation || !!current?.live;
export const useOccupied = () => useSyncExternalStore(listen, busyNow, busyNow);
const liveId = () => current?.live?.id;
export const useLiveId = () => useSyncExternalStore(listen, liveId, liveId);
export function blockMeditation() {
  if (!occupied()) return false;
  showToast(copy.busy, { why: 'blocked' });
  return true;
}

export async function invoke(owner: string, op: Parameters<typeof audio.call>[1], data: object = {}) {
  if (owner !== attached) throw Error('Detached');
  const value = await audio.call(owner, op, data);
  if (owner !== attached || value?.owner !== owner || value.version !== 1 || !Number.isFinite(value.sequence)) throw Error('Detached');
  if (!current || current.sequence <= value.sequence) {
    current = { ...value, readAt: performance.now() };
    notify();
  }
  return value;
}

export async function attach(owner: string) {
  if (owner !== attached) {
    if (reservation?.owner !== owner) reservation = undefined;
    current = undefined;
    attached = owner;
    failed = false;
    notify();
  }
  try { return await invoke(owner, 'attach'); }
  catch (error) {
    if (owner === attached && !current) { failed = true; notify(); }
    throw error;
  }
}
export async function detachMeditation(owner: string, erase: boolean) {
  const reserved = reservation?.owner === owner;
  if (reserved) reservation = undefined;
  if (attached === owner) {
    attached = '';
    current = undefined;
    notify();
  } else if (reserved) notify();
  if (!owner || !audio.available) return;
  // Native silences playback before anything can fail. Signing out or switching accounts must still finish.
  try { await audio.call(owner, 'detach', { erase }); }
  catch (error) { if (erase) throw error; }
}
export async function command(live: Live, op: 'pause' | 'resume' | 'stop' | 'extend' | 'levels', input = {}) {
  if (!current?.live || current.live.id !== live.id || live.generation !== current.live.generation) throw Error('Stale');
  return invoke(current.owner, op, { id: live.id, generation: live.generation, command: uuid(), ...input });
}
export async function reserve<T>(owner: string, work: (token: string) => Promise<T>, widget = false) {
  if (!audio.available) return work('');
  if (occupied() || (!widget && AppState.currentState !== 'active')) throw Error('Busy');
  const mine = { owner, token: uuid() };
  reservation = mine;
  notify();
  const { token } = mine;
  try {
    await audio.call(owner, 'reserve', { token });
    if (reservation !== mine) throw Error('Detached');
    return await work(token);
  } finally {
    await audio.call(owner, 'release', { token }).catch(() => {});
    if (reservation === mine) {
      reservation = undefined;
      notify();
    }
  }
}
/** Starts a timer from the home-screen widget. Returns why it could not begin, or undefined once `start` has run. */
export async function widgetStart(account: () => Promise<string | undefined>, start: () => Promise<void>) {
  if (!audio.available) { await start(); return; }
  const owner = await account().catch(() => undefined);
  if (!owner) return 'offline';
  let started = false;
  try { await reserve(owner, () => { started = true; return start(); }, true); }
  catch (error) { if (started) throw error; return 'busy'; }
}
export const report = (job: Promise<unknown>) => { void job.catch(() => showToast(copy.error, { tone: 'error' })); };
