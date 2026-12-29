/**
 * The session as it lies on the disk. A row that is there but incomplete says nothing about who left: only the server ends
 * a session, and only a row that is gone means nobody is signed in.
 */
type Stored = { refresh_token: string; access_token?: unknown; expires_at?: unknown; user?: { id?: unknown; email?: unknown } | null };

const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** Null when there is nothing in it the server could be asked about. */
function read(raw: string): Stored | null {
  try {
    const stored = JSON.parse(raw);
    return filled(stored?.refresh_token) ? stored : null;
  } catch {
    return null;
  }
}

/** Long ago. Not 0: the auth client takes that for "no end known", and hands out a token it never renews. */
const RUN_OUT = 1;

/**
 * What the auth client gets to see. It deletes a row that lacks a field and calls that a sign-out, so one with a gap is
 * shown as run out: the client then asks the server, whose answer replaces the row or ends the session.
 */
export function forAuthClient(raw: string | null): string | null {
  if (!raw) return null;
  const stored = read(raw);
  if (!stored) return null;
  if (filled(stored.access_token) && Number.isFinite(stored.expires_at) && stored.expires_at !== 0 && filled(stored.user?.id)) return raw;
  return JSON.stringify({ ...stored, access_token: filled(stored.access_token) ? stored.access_token : '', expires_at: RUN_OUT });
}

/** Whose session it is. Null: nobody is signed in. Undefined: it cannot be told. */
export function sessionOwner(raw: string | null): { id: string; email: string | null } | null | undefined {
  if (raw === null) return null;
  const user = read(raw)?.user;
  return filled(user?.id) ? { id: user.id, email: filled(user.email) ? user.email : null } : undefined;
}
