import type { GoingOn } from './autoApply.ts';

/** What an APK update asks before it closes the app. No platform imports, so it runs under node:test. */
export interface ApkInUse {
  /** Everything the user may be in the middle of, read now. A kind added later holds the update too. */
  look(): Promise<GoingOn>;
  /** Puts everything on disk. False when that failed. */
  save(): Promise<boolean>;
}

/** 'idle': the app was left and closes unseen. 'tapped': the user asked for the update on its own screen. */
export type ApkUpdateKind = 'idle' | 'tapped';

export function heldInMoment({ onTab, ...now }: GoingOn, kind: ApkUpdateKind): string | null {
  // Left on a screen opened from a tab: the user would come back to another one, without what it kept.
  if (kind === 'idle' && !onTab) return 'onTab';
  const held = Object.entries(now).find(([key, value]) => value
    // The update itself, and for a tapped one a message that was on screen when it was tapped.
    && key !== 'apkUpdate' && !(kind === 'tapped' && key === 'messageShown'));
  return held?.[0] ?? null;
}

/** Looking and saving take a moment. What takes longer may never end, and the user is waiting. */
const ANSWER_MS = 5000;

/** `work`, or `otherwise` once it has taken `ms`. */
export async function within<T>(ms: number, work: Promise<T>, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<T>((resolve) => { timer = setTimeout(() => resolve(otherwise), ms); })]);
  } finally {
    clearTimeout(timer);
  }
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
    const now = await within(ANSWER_MS, inUse.look(), null);
    return now ? heldInMoment(now, kind) : 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function saveForApk(): Promise<boolean> {
  try {
    return !!inUse && await within(ANSWER_MS, inUse.save(), false);
  } catch {
    return false;
  }
}

/** Whether the app may close: everything is on disk, and after that nothing is going on. */
export async function readyToClose(kind: ApkUpdateKind): Promise<boolean> {
  return await saveForApk() && await apkHeld(kind) === null;
}
