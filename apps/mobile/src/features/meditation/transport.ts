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
let locked = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());
const listen = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const snapshot = () => current;
export const useMeditation = () => useSyncExternalStore(listen, snapshot, snapshot);
export const occupied = () => locked || !!current?.live || (!!attached && audio.available && !current);
export const useOccupied = () => useSyncExternalStore(listen, occupied, occupied);
export function blockMeditation() {
  if (!occupied()) return false;
  showToast(copy.busy);
  return true;
}

export async function invoke(owner: string, op: Parameters<typeof audio.call>[1], data: object = {}) {
  if (owner !== attached) throw Error('Detached');
  const value = await audio.call(owner, op, data);
  if (owner !== attached || value.owner !== owner || value.version !== 1) throw Error('Detached');
  if (!current || current.sequence <= value.sequence) {
    current = { ...value, readAt: performance.now() };
    notify();
  }
  return value;
}

export function attach(owner: string) {
  if (owner !== attached) {
    current = undefined;
    attached = owner;
    notify();
  }
  return invoke(owner, 'attach');
}
export async function detachMeditation(owner: string, erase: boolean) {
  if (attached === owner) {
    attached = '';
    current = undefined;
    locked = false;
    notify();
  }
  if (owner && audio.available) await audio.call(owner, 'detach', { erase });
}
export async function command(live: Live, op: 'pause' | 'resume' | 'stop' | 'extend' | 'levels' | 'interrupt', input = {}) {
  if (!current?.live || current.live.id !== live.id || live.generation !== current.live.generation) throw Error('Stale');
  return invoke(current.owner, op, { id: live.id, generation: live.generation, command: uuid(), ...input });
}
export async function reserve<T>(owner: string, work: (token: string) => Promise<T>, widget = false) {
  if (!audio.available) return work('');
  if (occupied() || (!widget && AppState.currentState !== 'active')) throw Error('Busy');
  locked = true;
  notify();
  const token = uuid();
  try {
    await audio.call(owner, 'reserve', { token });
    return await work(token);
  } finally {
    await audio.call(owner, 'release', { token }).catch(() => {});
    locked = false;
    notify();
  }
}
export const report = (job: Promise<unknown>) => { void job.catch(() => showToast(copy.error)); };
