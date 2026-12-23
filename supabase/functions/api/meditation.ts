import { defaults, meditationKey, readMeditation, sounds, type Meditation } from "../../../packages/shared/meditation.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import type { Habit, Task } from "../../../packages/shared/types.ts";
import type { Supabase } from "./http.ts";

export const meditationFields = {
  duration_minutes: { type: "integer", minimum: 1, maximum: 180 },
  interval_bell_minutes: { type: "integer", minimum: 0, maximum: 60 },
  fade_after_minutes: { type: "integer", minimum: 0, maximum: 180, description: "Background fades to silence, bells continue. 0 = plays to the end." },
  end_bell: { type: "boolean" }, sound_id: { type: "string", enum: sounds },
  sound_volume: { type: "number", minimum: 0, maximum: 1 }, bell_volume: { type: "number", minimum: 0, maximum: 1 },
  completion_target: { oneOf: [
    { type: "object", properties: { kind: { type: "string", enum: ["none"] } }, required: ["kind"], additionalProperties: false },
    { type: "object", properties: { kind: { type: "string", enum: ["task", "habit"] }, id: { type: "string", format: "uuid" } },
      required: ["kind", "id"], additionalProperties: false },
  ] },
};
const fields = { duration_minutes: "durationMinutes", interval_bell_minutes: "intervalBellMinutes", fade_after_minutes: "fadeAfterMinutes", end_bell: "endBell",
  sound_id: "soundId", sound_volume: "soundVolume", bell_volume: "bellVolume", completion_target: "completionTarget" } as const;

export function rejectMeditationFields(args: Record<string, unknown>) {
  if (Object.keys(args).some(k => Object.hasOwn(fields, k) && args[k] !== undefined)) throw new RecordError("Use meditation_settings for these fields.");
}
type Row = { revision: number; payload: unknown };
const stale = "Read meditation_settings again before editing.";
function decode(value: unknown) {
  try { return readMeditation(meditationKey, value); }
  catch { throw new RecordError("Invalid or unsupported meditation settings."); }
}

async function resolve(db: Supabase, { completionTarget: t }: Meditation) {
  if (t.kind === "none") return t;
  const filter = { id: "eq." + t.id };
  if (t.kind === "task") {
    const [task] = await db.rest<Task[]>("tasks", filter);
    return { ...t, name: task?.title, available: !!task && !task.completed_at, due_at: task?.due_at };
  }
  const [habit] = await db.rest<Habit[]>("habits", filter);
  return { ...t, name: habit?.name, available: !!habit && !habit.archived_at };
}

export async function meditationRecord(db: Supabase, read: (db: Supabase, key: string) => Promise<Row | undefined>,
  args: Record<string, unknown>, edit: boolean) {
  const keys = Object.keys(args).filter(k => k !== "area" && !(edit && k === "revision"));
  if (edit ? !keys.length || keys.some(k => !Object.hasOwn(fields, k)) : keys.length) throw new RecordError("Check meditation fields.");
  const row = await read(db, meditationKey);
  let revision = row?.revision ?? 0;
  if (!Number.isSafeInteger(revision) || (row && revision < 1) || (edit && revision !== args.revision)) throw new RecordError(stale);
  const prior = row ? decode(row.payload) : defaults;
  const patch = Object.fromEntries(keys.map(k => [fields[k as keyof typeof fields], args[k]]));
  const value = decode({ ...prior, ...patch, ...("completion_target" in args && { bindingConflict: false }) });
  const target = await resolve(db, value);
  if ("completion_target" in args && "available" in target && !target.available) throw new RecordError("Select a live task or habit.");
  if (edit && !equalData(value, prior)) {
    const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + meditationKey }, "POST",
      { known: {}, changes: [{ key: meditationKey, revision, value }] });
    const saved = rows[0] ?? await read(db, meditationKey);
    if (saved?.revision !== revision + 1 || !equalData(saved.payload, value)) throw new RecordError(stale);
    revision = saved.revision;
  }
  return { area: args.area, revision, built_ins: sounds, binding_conflict: value.bindingConflict,
    value: { ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, value[v]])), completion_target: target } };
}
