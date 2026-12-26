import { ApiFailure } from '../../lib/apiErrors.ts';
import { mergeNotes } from './noteMerge.ts';

/** The server's own limit for a note. */
export const MAX_NOTES = 10_000;
/** Each refusal means another write landed, so more than a few in a row is not two people writing. */
const TRIES = 8;

interface Stored { notes: string | null; updated_at: string }
interface NotePort<T extends Stored> {
  read(): Promise<T>;
  /** Saves `notes` only while the row is still the one written at `at`. Undefined when it is not. */
  write(notes: string | null, at: string): Promise<T | undefined>;
  /** Saves `notes` whatever is stored. */
  force(notes: string | null): Promise<T>;
  /** Stops the save when the account changed between two requests. */
  current(): void;
}

/**
 * Saves a note changed here from `from` to `mine` on top of what is stored now. When another device writes between the
 * look and the save, the save is refused and made again on that device's text, so neither overwrites the other.
 */
export async function saveNote<T extends Stored>({ read, write, force, current }: NotePort<T>, from: string, mine: string): Promise<T> {
  let refused: string | undefined;
  for (let left = TRIES; left > 0; left--) {
    const there = await read();
    current();
    const merged = mergeNotes(from, mine, there.notes ?? '');
    const notes = merged.trim() ? merged : null;
    // Sent before and only its answer was lost, or written the same elsewhere.
    if (notes === there.notes) return there;
    // Both texts together don't fit. Neither may be cut or replaced, so what is stored stays.
    if (merged.length > MAX_NOTES) throw new ApiFailure(400, 'INVALID_INPUT', 'Note too long');
    // Refused although nobody wrote since: this server never takes the condition, and the queue must not wait for it.
    const saved = refused !== undefined && there.updated_at === refused ? await force(notes) : await write(notes, there.updated_at);
    current();
    if (saved) return saved;
    refused = there.updated_at;
  }
  // Not a refusal for good: the write stays in the queue and is tried again later.
  throw new ApiFailure(503, 'BUSY', 'The task keeps changing');
}

/** Whether `mine` holds a line that was not in `from`: writing that would be gone with the save. */
export function wroteLines(from: string, mine: string): boolean {
  const before = new Set(from.split(/\r?\n/));
  return mine.split(/\r?\n/).some(line => line.trim() && !before.has(line));
}
