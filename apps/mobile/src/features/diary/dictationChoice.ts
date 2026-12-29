import { useSyncExternalStore } from 'react';

import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

/** Of this phone, like the key itself. On for whoever never chose. */
const stored = createLocalStore<boolean>({ key: 'dayframe-voice-tidy', initial: true, parse: (raw) => raw === 'true', onError: warnLocalWrite });
/** Null until it is known. What cannot be read is a no, until the owner chooses again. */
let choice: boolean | null = null;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();

function settle(on: boolean) {
  choice = on;
  listeners.forEach((listener) => listener());
}
const read = () => reading ??= stored.getWhenReady().catch(() => false).then((on) => { if (choice === null) settle(on); });
function subscribe(listener: () => void) {
  listeners.add(listener);
  void read();
  return () => { listeners.delete(listener); };
}

/** Whether spoken words may be sent right now. */
export const dictationAllowed = (): boolean => choice ?? false;
/** For what is on screen. */
export const useDictationChoice = (): boolean => useSyncExternalStore(subscribe, dictationAllowed, dictationAllowed);

export async function readDictationChoice(): Promise<boolean> {
  await read();
  return dictationAllowed();
}

export function chooseDictation(on: boolean): void {
  settle(on);
  stored.set(on);
}
