import { parseTaskLinks } from "../../../packages/shared/taskLinks.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import type { Task, TaskTag } from "../../../packages/shared/types.ts";
import { ApiProblem } from "./http.ts";
import { asMap, editRecord, isObject, type Read } from "./records.ts";
import type { TaskAccess } from "./taskDetails.ts";

// A copy of a task with what hangs on it, as 할 일 복제 and 상위 할 일로 분리 make it on the phone. The server never changes
// a task's parent, so a subtask becomes a task of its own as a copy; deleting the original is a separate, confirmed step.
const linksKey = "dayframe-task-links-v1", remindersKey = "dayframe-reminder-overrides", appsKey = "dayframe-task-apps-v1",
  pomodorosKey = "dayframe-task-pomodoro-v1";
/** What create_tasks_with_kind takes in one transaction. */
const MAX_TASKS = 50;

const content = ({ kind, title, notes, priority, timezone }: Task) => ({ kind, title, notes, priority, timezone });
const timing = (task: Task) => ({
  ...(task.due_at ? { due_at: task.due_at, all_day: task.all_day } : {}),
  ...(task.recurrence_rule ? { recurrence_rule: task.recurrence_rule, recurrence_mode: task.recurrence_mode } : {}),
  ...(task.recurrence_local_time ? { recurrence_local_time: task.recurrence_local_time } : {}),
  ...(task.duration_minutes ? { duration_minutes: task.duration_minutes } : {}),
});

/** `alone`: a subtask becomes a task of its own. Otherwise the copy stands beside the original. */
export async function copyTask(api: TaskAccess, read: Read, id: string, alone: boolean) {
  const source = await api.call<Task>("GET", "tasks/" + id + "?include_kind=true");
  if (alone && !source.parent_task_id) throw new RecordError("top_level is for a subtask. This task already stands on its own.");
  const parent = alone ? await api.call<Task>("GET", "tasks/" + source.parent_task_id) : source;
  const childrenOf = async (of: string) => (await api.all<Task>("tasks?include_kind=true&parent_task_id=" + of, MAX_TASKS + 1))
    .sort((a, b) => a.position - b.position);

  // Parents first. A subtask set apart keeps its open subtasks at every level, with their dates. One under a done subtask
  // moves up to the nearest copied parent, or deleting the original would take it along. A plain copy takes the checklist:
  // every direct subtask, done ones too, open again and without dates.
  const found: Task[] = [source], walk: { id: string; under: string }[] = [{ id, under: id }];
  const parentOf = new Map<string, string>();
  let left = 0;
  for (let at = 0; at < walk.length; at++) {
    for (const child of await childrenOf(walk[at].id)) {
      const kept = !alone || !child.completed_at;
      if (kept) {
        found.push(child);
        parentOf.set(child.id, walk[at].under);
      } else left++;
      if (alone) walk.push({ id: child.id, under: kept ? child.id : walk[at].under });
    }
    if (walk.length > 200 || found.length > MAX_TASKS) throw new RecordError("This has more than " + (MAX_TASKS - 1) + " subtasks. Copy it in the app.");
  }
  if (found.some(task => task.kind !== "focus" && task.kind !== "check")) throw new RecordError("Task kind unavailable");

  const nested = !alone && source.parent_task_id;
  const siblings = (await api.all<Task>("tasks?state=open&parent_task_id=" + (nested || "root"), Infinity))
    .filter(task => nested || task.project_id === parent.project_id);
  const ids = new Map(found.map(task => [task.id, crypto.randomUUID() as string]));
  const copies = found.map((task, index) => ({
    id: ids.get(task.id)!, ...content(task), ...(alone || !index ? timing(task) : {}),
    ...(index ? { position: alone ? task.position : index * 1024, parent_task_id: ids.get(parentOf.get(task.id)!)! } : {
      position: siblings.reduce((max, item) => Math.max(max, item.position), 0) + 1024,
      ...(nested ? { parent_task_id: nested } : { project_id: parent.project_id, section_id: parent.section_id }),
    }),
  }));
  const copy = copies[0].id;
  try {
    await api.records(db => db.rest("rpc/create_tasks_with_kind", {}, "POST", { p_tasks: copies }));
  } catch (error) {
    // All or nothing. After a lost reply the new task tells which.
    try {
      await api.call<Task>("GET", "tasks/" + copy);
    } catch (check) {
      if (check instanceof ApiProblem && check.status === 404) throw error;
      throw new RecordError("The copy may already exist. Look for it with list_tasks before copying again.");
    }
  }

  const missing: string[] = [];
  const carry = (name: string, run: () => Promise<unknown>) => run().catch(() => { missing.push(name); });
  await carry("tags", async () => {
    // The hidden tag that marks 체크만 was set with the task. Setting it again changes nothing.
    const links = (await api.all<TaskTag>("task-tags", Infinity)).filter(link => alone ? ids.has(link.task_id) : link.task_id === id);
    for (let i = 0; i < links.length; i += 20) {
      await Promise.all(links.slice(i, i + 20).map(link => api.call("PUT", "tasks/" + ids.get(link.task_id) + "/tags/" + link.tag_id)));
    }
  });
  /** Entries of a map by task ID, again under the copies' IDs. */
  const again = (map: Record<string, unknown>, change = (value: unknown) => value) =>
    Object.fromEntries([...ids].filter(([old]) => old in map).map(([old, now]) => [now, change(map[old])]));
  const edit = (key: string, change: (map: Record<string, unknown>) => Record<string, unknown>) =>
    api.records(db => editRecord(db, read, key, payload => payload === null ? null : { ...asMap(payload), ...change(asMap(payload)) }));
  await carry("linked apps", () => edit(appsKey, map => again(map)));
  await carry("뽀모도로", () => edit(pomodorosKey, map => again(map)));
  if (alone) {
    await carry("reminders", () => edit(remindersKey, all => isObject(all.tasks) ? { tasks: { ...all.tasks, ...again(all.tasks) } } : {}));
    await carry("start conditions", () => edit(linksKey, map => again(map, link =>
      isObject(link) && link.kind === "task" && ids.has(link.id as string) ? { ...link, id: ids.get(link.id as string) } : link)));
  }
  const waiting = alone ? Object.entries(parseTaskLinks((await api.records(db => read(db, linksKey)).catch(() => undefined))?.payload))
    .filter(([owner, link]) => link.kind === "task" && ids.has(link.id) && !ids.has(owner))
    .map(([owner, link]) => ({ id: owner, copy_to_wait_for: ids.get(link.id) })) : [];
  return {
    added: { id: copy, title: source.title, subtasks: found.length - 1 },
    ...(alone ? { original: { id, title: source.title, still_there: true, done_subtasks_not_copied: left },
      next: "The original subtask is still there. "
        + (waiting.length ? "First set start_after of every task in waiting_for_original to its copy, or the delete drops that condition. " : "")
        + "Then preview delete_task for the original, and delete it after the owner confirms.",
      ...(waiting.length ? { waiting_for_original: waiting } : {}) } : {}),
    ...(missing.length ? { warning: "Copied without its " + missing.join(" and ") + ". Do not copy again." } : {}),
  };
}
