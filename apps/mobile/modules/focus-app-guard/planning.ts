import { requireOptionalNativeModule } from 'expo';

export interface NativePlanning {
  capability(): number;
  sync(snapshot: string): Promise<string>;
  finish(owner: string, date: string, outcome: 'done' | 'skipped' | 'release', at: string): Promise<string>;
  acknowledge(owner: string, entries: string): Promise<void>;
  detach(owner: string, erase: boolean): Promise<void>;
}

// Autolinked in the same Android library as FocusGuard, independently versioned at the bridge.
export function nativePlanning(): NativePlanning | null {
  try {
    const mod = requireOptionalNativeModule<NativePlanning>('DayframePlanning');
    return mod?.capability?.() === 1 && typeof mod.sync === 'function' && typeof mod.finish === 'function' &&
      typeof mod.acknowledge === 'function' && typeof mod.detach === 'function' ? mod : null;
  } catch {
    return null;
  }
}
