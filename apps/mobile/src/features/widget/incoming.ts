import { claimedAccountId } from '@/data/client';

import resolutionWall from '../../../modules/resolution-wall';
import type { SharedText } from './shared';

// Taken by the capture screen in this run. One that Android's side could not let go of is not offered again.
const accepted = new Set<string>();
const listeners = new Set<() => void>();

/** What other apps shared for this account and no screen has taken yet, oldest first. Rejects when it cannot be read. */
export async function waitingShares(account: string): Promise<SharedText[]> {
  // Asking also gives this account what came while nobody was signed in.
  if (!resolutionWall || claimedAccountId() !== account) return [];
  const texts = await resolutionWall.waitingShared(account);
  if (claimedAccountId() !== account) return [];
  const left = texts.filter(({ id }) => accepted.has(id)).map(({ id }) => id);
  if (left.length) void resolutionWall.dropShared(left).catch(() => {});
  return texts.filter(({ id }) => !accepted.has(id));
}

/**
 * The texts behind `/resolution/capture?shares=<id>,<id>`, in that order. One that is unknown, taken already or another
 * account's is left out. Rejects when they cannot be read, which is not the same as none.
 */
export async function readShares(ids: string[]): Promise<SharedText[]> {
  const account = claimedAccountId();
  if (!account || !ids.length) return [];
  const texts = new Map((await waitingShares(account)).map((share) => [share.id, share]));
  return [...new Set(ids)].flatMap((id) => texts.get(id) ?? []);
}

/** Forgets them. Only once what became of them is on disk: this was their other copy. Never rejects. */
export async function acceptShares(ids: string[]): Promise<void> {
  if (!ids.length) return;
  ids.forEach((id) => accepted.add(id));
  await resolutionWall?.dropShared(ids).catch(() => {});
  listeners.forEach((listener) => listener());
}

export function onAccepted(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
