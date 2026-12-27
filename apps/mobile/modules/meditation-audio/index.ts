import { requireOptionalNativeModule } from 'expo';

import type { Frozen, Receipt } from '../../src/features/meditation/settlement';

export type Live = {
  id: string; generation: number; phase: 'playing' | 'paused' | 'preparing'; reason?: 'user' | 'route' | 'focus';
  spec: Frozen; bed: number; bell: number; source: string; active: number;
  /** The background is over and only the bells go on. */
  silent?: boolean;
  /** Set when the bell interval was changed during this session. */
  interval?: number; remaining: number; total: number;
};
export type Snapshot = {
  version: 1; owner: string; sequence: number; pending: number;
  /** The app was closed while playing. `rescued` is set when the minutes until then were saved: what was linked. */
  interrupted: boolean; rescued?: 'none' | 'habit' | 'task';
  notifications: boolean; tracks: Record<string, string>; local: string; live?: Live;
  /** Percent of the file that is being copied in. */
  importing?: number;
  /** Only in the answer to `import`: just the first 40 minutes were kept. */
  trimmed?: boolean;
};
type Operation = 'attach' | 'snapshot' | 'reserve' | 'release' | 'start' | 'pause' | 'resume' | 'extend' | 'levels' | 'stop'
  | 'checkpoint' | 'ack' | 'detach' | 'import' | 'cancelImport' | 'rename' | 'delete' | 'select'
  | 'preview' | 'clearNotice';
type Native = {
  call(op: Operation | 'pending', payload: string): Promise<string>;
  addListener(event: 'change', listener: () => void): { remove(): void };
  pick(): Promise<{ name: string; uri: string } | null>;
  stopPreview(): Promise<void>;
};
const native = requireOptionalNativeModule<Native>('DayframeMeditationAudio');

export const audio = {
  available: !!native,
  subscribe: (fn: () => void) => native?.addListener('change', fn),
  async call(owner: string, op: Operation, input: object = {}): Promise<Snapshot> {
    if (!native || !owner) throw new Error('Unavailable');
    return JSON.parse(await native.call(op, JSON.stringify({ ...input, owner })));
  },
  async pending(owner: string): Promise<Receipt[]> {
    if (!native || !owner) return [];
    return JSON.parse(await native.call('pending', JSON.stringify({ owner })));
  },
  pick: () => native?.pick(),
  async stopPreview() {
    try { await native?.stopPreview?.(); } catch { /* The activity may already have closed the player. */ }
  },
};
