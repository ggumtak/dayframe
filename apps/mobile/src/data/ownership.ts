/** Whose data is on this phone, by the three places that say so. Empty and missing are the same: that place does not know. */
export interface Owners { marker: string | null; records: string | null; preferences: string | null }

/**
 * What the account signing in finds. `clear`: something names another account, or did until it was signed out here. Never
 * because a marker is missing: what is only on this phone could not be brought back. `previous`: who was here before,
 * as far as it is known.
 */
export function claimPlan(id: string, { marker, records, preferences }: Owners): { clear: boolean; previous: string | null } {
  if (marker) return { clear: marker !== id, previous: marker };
  const owner = records || preferences;
  return { clear: !!owner && owner !== id, previous: owner === id ? id : null };
}
