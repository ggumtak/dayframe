import { RecordError } from "../../../packages/shared/personalRecords.ts";
import type { Task } from "../../../packages/shared/types.ts";
import { ApiProblem } from "./http.ts";
import type { TaskAccess } from "./taskDetails.ts";

// The owner writes in the same note on the phone, so an assistant may only replace the text it has read, and only
// while that is still what is stored.

const MAX_NOTES = 10_000;
/** Each miss means another write landed on the task, so more than a few in a row is no coincidence. */
const TRIES = 8;

export const noteProperties = {
  notes: { type: "string", description: "The whole new note, or an empty string to clear it. A task that already has a note also needs notes_revision" },
  notes_revision: { type: "string", description: "Copied from the answer that showed the note you changed" },
  append_notes: { type: "string", description: "Text to add below the current note, only the new part. Needs no notes_revision" },
} as const;

/** What the database cannot hold: NUL, and half of a character pair. */
const unstorable = /[\0\uD800-\uDFFF]/u;
export function requireStorable(name: string, value: string) {
  if (unstorable.test(value)) throw new RecordError(name + " holds a character that cannot be saved. Nothing was saved.");
}

/** What a task holds. A longer text is refused: cut, it would pass for saved whole. */
export function taskNotes(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  requireStorable("notes", value);
  if (value.length > MAX_NOTES) throw new RecordError("notes holds up to " + MAX_NOTES + " characters. Nothing was saved.");
  return value;
}

/** Made from the text alone, so no other change to the task matters. The letter keeps clients from reading it as a number. */
async function revisionOf(notes: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(notes)));
  return "n" + [...bytes.slice(0, 8)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The note as every answer gives it: whole, with its revision. */
export const shownNotes = async (notes: string | null | undefined) =>
  notes ? { notes, notes_revision: await revisionOf(notes) } : {};

/** A row of list_history. A completion holds the task as it was then. */
export async function withRevision(row: unknown): Promise<unknown> {
  const { notes, task } = row as { notes?: unknown; task?: unknown };
  if (task && typeof task === "object") return { ...row as object, task: await withRevision(task) };
  return typeof notes === "string" ? { ...row as object, ...await shownNotes(notes) } : row;
}

/** A refusal carries the stored note as a field, as list_tasks does, so the next call needs no other tool. */
const refusal = async (message: string, stored: string | null) =>
  new RecordError(JSON.stringify({ error: message, ...(stored ? await shownNotes(stored) : { notes: "" }) }));

/** What becomes of the stored note. Throws when it may not be changed, and returns it as it is when there is nothing to do. */
export type NoteEdit = (stored: string | null) => Promise<string | null>;

const unlisted = " These are update_task fields even if your tool list does not show them yet.";

/** Checks the arguments. Undefined when the call leaves the note alone. */
export function planNote({ notes, append_notes: added, notes_revision: given }: Record<string, unknown>): NoteEdit | undefined {
  for (const [name, value] of Object.entries({ notes, append_notes: added, notes_revision: given })) {
    if (value !== undefined && typeof value !== "string") throw new RecordError(name + " must be text. Nothing was saved.");
  }
  if (notes !== undefined && added !== undefined) throw new RecordError("Send notes or append_notes, not both. Nothing was saved.");

  if (typeof added === "string") {
    if (!added.trim()) throw new RecordError("append_notes is empty. Nothing was saved.");
    requireStorable("append_notes", added);
    return async stored => {
      const seen = !!given && !!stored && given === await revisionOf(stored);
      // Asked again after its answer was lost. Whoever has seen the text there and sends that revision wants it twice.
      if (!seen && endsWith(stored ?? "", added)) return stored;
      if (given && !seen) {
        throw await refusal("Nothing was saved. The note is no longer the one notes_revision stands for: the current one is here in notes. "
          + "If your text is not in it yet, call again with append_notes and no notes_revision, and with the other fields of this call.", stored);
      }
      const joined = stored?.trim() ? stored + (stored.endsWith("\n") ? "" : "\n") + added : added;
      if (joined.length > MAX_NOTES) {
        throw new RecordError("A note holds up to " + MAX_NOTES + " characters. This one has " + (stored?.length ?? 0) + " and append_notes "
          + added.length + ". Nothing was saved.");
      }
      return joined;
    };
  }

  if (notes === undefined) return undefined;
  const wanted = taskNotes(notes);
  return async stored => {
    // Also the answer to the same call sent again.
    if ((stored ?? "") === (wanted ?? "")) return stored;
    if (given ? !!stored && given === await revisionOf(stored) : !stored?.trim()) return wanted;
    if (!stored?.trim()) {
      throw await refusal("Nothing was saved. The note was cleared after you read it. If your text should still be there, call again without notes_revision, "
        + "and with the other fields of this call.", stored);
    }
    throw await refusal("Nothing was saved. " + (given ? "The note changed after you read it" : "This task already has a note, and replacing or clearing it needs notes_revision")
      + ". The current note and its notes_revision are here. The owner may have written in it: put your change into this text, keep the rest, and call update_task again "
      + "with the whole result in notes, this notes_revision and the other fields of this call. To only add text, send append_notes instead of notes, without notes_revision."
      + unlisted, stored);
  };
}

const lines = (text: string) => text.replaceAll("\r\n", "\n").trimEnd();
function endsWith(stored: string, added: string): boolean {
  const all = lines(stored), last = lines(added).replace(/^\n+/, "");
  return all === last || all.endsWith("\n" + last);
}

/**
 * Saves the note on its own, only while the row is still the one that was read, as the app does: every write moves
 * `updated_at` on. After another write the note is read and judged again. It is never saved without the condition.
 */
export async function saveNote(api: TaskAccess, task: Task, edit: NoteEdit): Promise<{ task: Task; changed: boolean }> {
  const { id } = task;
  const read = () => api.call<Task>("GET", "tasks/" + id);
  for (let left = TRIES; left > 0; left--) {
    const notes = await edit(task.notes);
    if (notes === task.notes) return { task, changed: false };
    const saved = await api.records(db => db.rest<Task[]>("tasks", { id: "eq." + id, updated_at: "eq." + task.updated_at },
      "PATCH", { notes }, "return=representation")).catch(async error => {
      if (error instanceof ApiProblem && error.status < 500) throw new RecordError(error.message + ". Nothing was saved.");
      // Its answer may be all that was lost.
      const now = await read().catch(() => null);
      if (now && now.notes === notes) return [now];
      const doubt = "It is not certain whether the note was saved, and nothing else in this call was. ";
      if (!now) throw new RecordError(doubt + "Read the task with list_tasks before sending it again.");
      throw await refusal(doubt + "The current note is here. If your text is in it, send only the other fields of this call. If not, call again with this notes_revision."
        + unlisted, now.notes);
    });
    if (saved.length) return { task: saved[0], changed: true };
    task = await read();
  }
  throw new RecordError("The task keeps changing on another device. Nothing was saved. Try again in a moment.");
}
