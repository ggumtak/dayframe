import { equalData } from "../../../packages/shared/dayChanges.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { cleanReminder, MAX_LEAD_MINUTES, type TaskReminder } from "../../../packages/shared/reminderPrefs.ts";
import { canFollowTask, parseTaskLinks, repositionInTodayOrder, taskDescendantIds, type TaskLink } from "../../../packages/shared/taskLinks.ts";
import { positionsFor } from "../../../packages/shared/taskOrdering.ts";
import type { Habit, Section, Task } from "../../../packages/shared/types.ts";
import type { Supabase } from "./http.ts";

// What a task has besides its title and dates: its section, its place in the list, its own reminder and what it starts
// after. Section and place are columns. The reminder and the start condition are account records, as on the phone.
type Args = Record<string, unknown>;
type Row = { revision: number; payload: unknown };
type Read = (db: Supabase, key: string) => Promise<Row | undefined>;
export interface TaskAccess {
  all<T>(path: string, limit?: number): Promise<T[]>;
  call<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T>;
  records<T>(run: (db: Supabase) => Promise<T>): Promise<T>;
}
type Place = { id?: string; project: string | null; parent: string | null };

const linksKey = "dayframe-task-links-v1", remindersKey = "dayframe-reminder-overrides", orderKey = "dayframe-today-order-v1";
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const refTo = (field: string, description: string) =>
  ({ type: "object", properties: { [field]: { type: "string", description } }, required: [field], additionalProperties: false });

// null never means "clear" here: some assistants send it for every argument they leave out, and mcp.ts drops it.
export const detailProperties = {
  section: { type: "string", description: "Section name or ID inside the task's list. Empty string: no section" },
  duration_minutes: { type: "integer", minimum: 0, maximum: 1440, description: "0 clears" },
  reminder: { type: ["integer", "string"], description: "Minutes before the due time (0–" + MAX_LEAD_MINUTES + "), off, or default for the app's setting. An all-day task rings only whole days early (1440 = the day before)" },
  start_after: { description: "The task waits until this open task or habit is done. none removes it",
    oneOf: [{ type: "string", enum: ["none"] }, refTo("task_id", "from list_tasks"), refTo("habit_id", "from list_habits")] },
} as const;
export const placeProperty = {
  description: "Place among the open tasks of the same list section, or among the subtasks of one parent. Shown where the owner sorts by hand",
  oneOf: [{ type: "string", enum: ["top", "bottom"] }, refTo("before", "task ID"), refTo("after", "task ID")],
} as const;

/** One change to a record on its newest revision. `change` returns its input when there is nothing to do. */
async function editRecord(db: Supabase, read: Read, key: string, change: (payload: unknown) => unknown): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await read(db, key);
    const before = row?.payload ?? null;
    const value = change(before);
    if (value === before || equalData(value, before)) return;
    const revision = row?.revision ?? 0;
    const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
      { known: {}, changes: [{ key, revision, value }] });
    const saved = rows[0] ?? await read(db, key);
    if (saved?.revision === revision + 1 && equalData(saved.payload, value)) return;
  }
  throw new RecordError("This kept changing on another device. Read again before retrying.");
}

function map(payload: unknown): Record<string, unknown> {
  if (payload === null) return {};
  if (!isObject(payload)) throw new RecordError("Unreadable record. Do not overwrite.");
  return payload;
}

function reference(value: unknown, fields: readonly string[], message: string): [field: string, id: string] {
  const entries = isObject(value) ? Object.entries(value) : [];
  if (entries.length !== 1 || !fields.includes(entries[0][0]) || typeof entries[0][1] !== "string" || !uuid.test(entries[0][1])) {
    throw new RecordError(message);
  }
  return [entries[0][0], entries[0][1].toLowerCase()];
}

const siblingsOf = (tasks: Task[], place: Place, section: string | null) => tasks
  .filter(task => task.id !== place.id && (place.parent || task.project_id === place.project && task.section_id === section))
  .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));

export interface DetailPlan {
  /** Columns to save with the task itself. */
  patch: Record<string, unknown>;
  /** The rest, once the task is saved. Returns what could not be saved. */
  finish(id: string): Promise<string[]>;
}

/**
 * Checks every detail before anything is written, so a wrong name or ID never leaves a half-applied change.
 * `place` is where the task will be after this edit; `current` is its section now.
 */
export async function planDetails(api: TaskAccess, read: Read, place: Place, current: string | null, args: Args): Promise<DetailPlan> {
  const patch: Record<string, unknown> = {};
  const later: { name: string; run(id: string): Promise<unknown> }[] = [];
  let section = current;

  if (args.section !== undefined) {
    if (typeof args.section !== "string") throw new RecordError("section must be a section name or ID, or an empty string.");
    const wanted = args.section.trim();
    if (place.parent) throw new RecordError("A subtask has no section of its own.");
    section = null;
    if (wanted) {
      const found = (await api.all<Section>("sections")).filter(item => item.project_id === place.project
        && (item.id === wanted.toLowerCase() || item.name.trim().toLowerCase() === wanted.toLowerCase()));
      if (!found.length) throw new RecordError("That list has no such section. Read list_projects, or add it with edit_item first.");
      if (found.length > 1) throw new RecordError("Several sections have this name. Use the ID from list_projects.");
      section = found[0].id;
    }
    patch.section_id = section;
  }

  if (args.duration_minutes !== undefined) {
    const minutes = args.duration_minutes as number;
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw new RecordError("duration_minutes must be 1–1440, or 0 to clear it.");
    patch.duration_minutes = minutes || null;
  }

  if (args.position !== undefined) {
    const siblings = siblingsOf(await api.all<Task>("tasks?state=open&parent_task_id=" + (place.parent ?? "root"), Infinity), place, section);
    let index = args.position === "top" ? 0 : siblings.length;
    if (args.position !== "top" && args.position !== "bottom") {
      const [side, anchor] = reference(args.position, ["before", "after"], "position must be top, bottom, {before: task_id} or {after: task_id}.");
      index = siblings.findIndex(task => task.id === anchor);
      if (index < 0) throw new RecordError("The reference must be another open task of the same section or the same parent.");
      if (side === "after") index++;
    }
    const moved = { id: "moved", position: NaN };
    const placed = siblings.length ? positionsFor([...siblings.slice(0, index), moved, ...siblings.slice(index)], moved) : [{ id: "moved", position: 1024 }];
    patch.position = placed.find(item => item.id === "moved")!.position;
    const others = placed.filter(item => item.id !== "moved");
    if (others.length) later.push({ name: "the order of the other tasks", run: async () => {
      for (let i = 0; i < others.length; i += 20) {
        await Promise.all(others.slice(i, i + 20).map(({ id, position }) => api.call("PATCH", "tasks/" + id, { position })));
      }
    } });
  }

  if (args.reminder !== undefined) {
    const value = args.reminder;
    if (value !== "default" && value !== "off" && !(Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_LEAD_MINUTES)) {
      throw new RecordError("reminder must be minutes from 0 to " + MAX_LEAD_MINUTES + ", off or default.");
    }
    later.push({ name: "the reminder", run: id => api.records(db => editRecord(db, read, remindersKey, payload => {
      const all = map(payload), tasks = map(all.tasks ?? null);
      if (value === "default" ? !(id in tasks) : tasks[id] === value) return payload;
      const next = { ...tasks };
      if (value === "default") delete next[id];
      else next[id] = value;
      return { ...all, habits: all.habits ?? {}, tasks: next };
    })) });
  }

  if (args.start_after !== undefined) {
    let link: TaskLink | null = null;
    if (args.start_after !== "none") {
      if (place.parent) throw new RecordError("A subtask cannot wait for something else.");
      const [field, target] = reference(args.start_after, ["task_id", "habit_id"], "start_after must be {task_id}, {habit_id} or none.");
      link = { kind: field === "task_id" ? "task" : "habit", id: target };
      if (link.kind === "habit") {
        if (!(await api.all<Habit>("habits", Infinity)).some(habit => habit.id === target && !habit.archived_at)) {
          throw new RecordError("start_after needs an active habit from list_habits.");
        }
      } else {
        const open = await api.all<Task>("tasks?state=open&parent_task_id=root", Infinity);
        if (target === place.id || !open.some(task => task.id === target)) throw new RecordError("start_after needs another open task that is not a subtask.");
        const links = parseTaskLinks((await api.records(db => read(db, linksKey)))?.payload);
        if (place.id && !canFollowTask(place.id, target, links)) throw new RecordError("That task already waits for this one.");
      }
    }
    later.push({ name: "the start condition", run: id => api.records(async db => {
      let had = false, links: Record<string, TaskLink> = {};
      await editRecord(db, read, linksKey, payload => {
        const all = map(payload);
        links = parseTaskLinks(all);
        had = id in all;
        if (link?.kind === "task" && !canFollowTask(id, link.id, links)) throw new RecordError("That task already waits for this one.");
        if (link ? links[id]?.kind === link.kind && links[id].id === link.id : !had) return payload;
        const next = { ...all };
        if (link) next[id] = link;
        else delete next[id];
        return next;
      });
      // As in the app: in a hand-sorted Today the task, with everything that waits for it, follows what it waits for.
      if (link || had) await editRecord(db, read, orderKey, payload => Array.isArray(payload) && payload.every(key => typeof key === "string")
        ? repositionInTodayOrder(payload, id, link && (link.kind === "habit" ? "habit:" + link.id : link.id), taskDescendantIds(id, links)) : payload);
    }) });
  }

  return { patch, async finish(id) {
    const failed: string[] = [];
    for (const { name, run } of later) {
      try { await run(id); } catch { failed.push(name); }
    }
    return failed;
  } };
}

export type DetailReader = (task: Task) => { section?: string; reminder?: TaskReminder; start_after?: { task_id: string } | { habit_id: string } };

/** Section, own reminder and start condition for a list of tasks. Tasks are still listed when these cannot be read. */
export async function detailReader(api: TaskAccess, read: Read): Promise<DetailReader> {
  const [sections, records] = await Promise.all([
    api.all<Section>("sections").catch(() => []),
    api.records(db => Promise.all([read(db, linksKey), read(db, remindersKey)])).catch(() => []),
  ]);
  const names = new Map(sections.map(section => [section.id, section.name]));
  const links = parseTaskLinks(records[0]?.payload);
  const own = isObject(records[1]?.payload) && isObject(records[1].payload.tasks) ? records[1].payload.tasks : {};
  return task => {
    const section = task.section_id && names.get(task.section_id), reminder = cleanReminder(own[task.id]), link = links[task.id];
    return {
      ...(section ? { section } : {}), ...(reminder === undefined ? {} : { reminder }),
      ...(link ? { start_after: link.kind === "task" ? { task_id: link.id } : { habit_id: link.id } } : {}),
    };
  };
}
