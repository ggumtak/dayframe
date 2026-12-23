import { equalData } from "../../../packages/shared/dayChanges.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import type { FocusSession, Habit, Task } from "../../../packages/shared/types.ts";
import { type Entry, exerciseInfo, monthKey, readWorkout } from "../../../packages/shared/workout.ts";
import { confirmDelete, ConfirmFailure, confirmProperties } from "./deleteConfirmation.ts";
import type { Supabase } from "./http.ts";
import { removeReadingBook } from "./reading.ts";
import { editRecord, type Read } from "./records.ts";
import type { TaskAccess } from "./taskDetails.ts";

// One saved record at a time: a focus record, a workout, a book. Each goes the way the app's own delete goes.
type Args = Record<string, unknown>;
export const recordAreas = ["focus_sessions", "workouts", "reading"] as const;
export type RecordArea = typeof recordAreas[number];
export const isRecordArea = (area: unknown): area is RecordArea => recordAreas.some(name => name === area);

const changed = "It changed. Nothing was deleted. Preview again.";
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `today` is the owner's logical day, asked for only by reading. The caller has checked 개인 기록 for the other two. */
export function deleteRecord(api: TaskAccess, read: Read, args: Args, today: (db: Supabase) => Promise<string>) {
  const area = args.area as RecordArea;
  const allowed = ["area", "id", ...Object.keys(confirmProperties), ...(area === "workouts" ? ["date"] : [])];
  const extra = Object.keys(args).find(key => !allowed.includes(key));
  if (extra) throw new ConfirmFailure(extra + " does not belong to this delete.");
  if (typeof args.id !== "string" || !args.id || args.id.length > 512) throw new ConfirmFailure("Supply id from the matching read.");
  if (area === "focus_sessions") return deleteFocus(api, args, args.id);
  if (area === "workouts") return deleteWorkout(api, read, args, args.id);
  const id = args.id;
  return api.records(async db => removeReadingBook(db, args, id, await today(db)));
}

async function deleteFocus(api: TaskAccess, args: Args, id: string) {
  if (!uuid.test(id)) throw new ConfirmFailure("id must be a focus record from list_history focus.");
  const find = (db: Supabase) => db.rest<FocusSession[]>("focus_sessions", { id: "eq." + id });
  const [session] = await api.records(find);
  if (!session) throw new RecordError("No focus record with that ID. Read list_history focus again.");
  if (session.status === "running") throw new ConfirmFailure("This timer is still running. It is ended on the phone.");
  const { started_at, ended_at, task_id, habit_id } = session;
  // Names only help the owner recognise it. One deleted since is simply left out.
  const name = <T>(path: string, pick: (row: T) => string) => api.call<T>("GET", path).then(pick).catch(() => undefined);
  const [task, habit] = await Promise.all([
    task_id ? name<Task>("tasks/" + task_id, row => row.title) : undefined,
    habit_id ? name<Habit>("habits/" + habit_id, row => row.name) : undefined,
  ]);
  const minutes = ended_at ? Math.max(0, Math.round((Date.parse(ended_at) - Date.parse(started_at)) / 60_000)) : null;
  return confirmDelete(args, {
    area: "focus_sessions", id, name: started_at, state: session,
    item: { id, started_at, ended_at, minutes, status: session.status, ...(task ? { task } : {}), ...(habit ? { habit } : {}) },
    // Only completed records are counted (features/focus/model.ts).
    warning: "Permanent: the focus record is erased and cannot be restored. "
      + (session.status === "completed" ? "Its minutes leave the day's and the week's focus totals. " : "It was stopped early, so no focus total changes. ")
      + "The task, the habit's checks and any practice entry made from it stay.",
    // A lost reply is settled by looking: gone means deleted.
    remove: () => api.records(async db => {
      let rows: unknown;
      try {
        rows = await db.rest<unknown[]>("focus_sessions", { id: "eq." + id, status: "neq.running" }, "DELETE", undefined, "return=representation");
      } catch (error) {
        const left = await find(db).catch(() => null);
        if (left && !left.length) return;
        throw error;
      }
      if (!Array.isArray(rows) || rows.length !== 1) throw new ConfirmFailure(changed);
    }),
  });
}

async function deleteWorkout(api: TaskAccess, read: Read, args: Args, id: string) {
  const { date } = args;
  if (typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)) {
    throw new ConfirmFailure("Supply date, the UTC date of the session's started_at from get_personal_record workout_month.");
  }
  const key = monthKey(Date.parse(date.slice(0, 7) + "-01"));
  const page = (payload: unknown) => {
    try { return readWorkout(key, payload ?? { version: 1, rows: [] }); }
    catch { throw new RecordError("Unreadable workout records. Do not overwrite."); }
  };
  const entry = page((await api.records(db => read(db, key)))?.payload).rows
    .find((row): row is Entry => row.id === id && !("deleted" in row) && new Date(row.start).toISOString().slice(0, 10) === date);
  if (!entry) throw new RecordError("No saved workout with that ID on that date. Read get_personal_record workout_month again.");
  const exercises = entry.blocks.flat().map(([label, sets]) => {
    const { name, memo } = exerciseInfo(label);
    return { name, sets: sets.length, ...(memo ? { memo } : {}) };
  });
  return confirmDelete(args, {
    area: "workouts", id, name: entry.name, state: entry,
    item: { id, name: entry.name, started_at: new Date(entry.start).toISOString(), ended_at: new Date(entry.end).toISOString(), exercises },
    warning: "Permanent: this workout, its sets and its 한 줄 메모 are erased on every phone and cannot be restored here. "
      + "The routine and 팁 stay. The next routine in the rotation and the suggested weights then follow the records that are left.",
    remove: () => api.records(db => editRecord(db, read, key, payload => {
      const now = page(payload), row = now.rows.find(row => row.id === id);
      if (!row) throw new ConfirmFailure(changed);
      // Already gone, here or on the phone.
      if ("deleted" in row) return payload;
      if (!equalData(row, entry)) throw new ConfirmFailure(changed);
      // What the app leaves behind, so a phone that was offline does not bring the workout back.
      return { ...now, rows: now.rows.map(row => row.id === id ? { id, deleted: true } : row) };
    })),
  });
}
