/** What an APK update asks before it closes the app. No platform imports, so it runs under node:test. */
export interface ApkInUse {
  /**
   * Everything the user may be in the middle of, read now: the moment the over-the-air update looks at. Each true
   * answer holds the update, also one added later, except those in `beside`.
   */
  look(): Promise<object>;
  /** Puts everything on disk. False when that failed. */
  save(): Promise<boolean>;
}

/** 'idle': the app was left and closes unseen. 'tapped': the user asked for the update on its own screen. */
export type ApkUpdateKind = 'idle' | 'tapped';

/** Says where the app is or how it was opened, not that something would be lost. */
const beside: Record<ApkUpdateKind, readonly string[]> = {
  idle: ['inFront', 'used', 'openedByLink', 'apkUpdate', 'onTab'],
  tapped: ['inFront', 'used', 'openedByLink', 'apkUpdate', 'onTab', 'messageShown'],
};

export function heldInMoment(moment: object, kind: ApkUpdateKind): string | null {
  const seen = Object.entries(moment);
  // Left on a screen opened from a tab: the user would come back to another one.
  if (kind === 'idle' && seen.some(([key, value]) => key === 'onTab' && value !== true)) return 'onTab';
  return seen.find(([key, value]) => value === true && !beside[kind].includes(key))?.[0] ?? null;
}

let inUse: ApkInUse | null = null;

/** Connects the app's answer. Until then every update counts as held. Undo with the result. */
export function setApkInUse(answer: ApkInUse): () => void {
  inUse = answer;
  return () => { if (inUse === answer) inUse = null; };
}

/** Why the app must not be closed now, or null. Whatever cannot be read counts as a reason. */
export async function apkHeld(kind: ApkUpdateKind): Promise<string | null> {
  if (!inUse) return 'unknown';
  try {
    return heldInMoment(await inUse.look(), kind);
  } catch {
    return 'unknown';
  }
}

export async function saveForApk(): Promise<boolean> {
  try {
    return !!inUse && await inUse.save();
  } catch {
    return false;
  }
}

/** Whether the app may close: nothing going on, everything on disk, and still nothing going on. */
export async function readyToClose(kind: ApkUpdateKind): Promise<boolean> {
  return await apkHeld(kind) === null && await saveForApk() && await apkHeld(kind) === null;
}
