import { completionPlan } from "../../../packages/shared/completionPlan.ts";
import type { Task, TaskCompletion } from "../../../packages/shared/types.ts";

type Api = { call<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T>; all<T>(path: string, limit?: number): Promise<T[]> };
type Completed = { task: Task; subtasks_completed: number; subtasks_reset: number };

export class CompletionFailure extends Error {}

const status = (error: unknown) => (error as { status?: number }).status;
const reason = (error: unknown) => status(error) === undefined ? "Dayframe could not be reached" : (error as Error).message;

/** One ID for completing exactly this state of a task, so asking again answers with the first result. */
async function requestId(parts: readonly string[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)))).slice(0, 16);
  bytes[6] = bytes[6] & 0x0f | 0x80;
  bytes[8] = bytes[8] & 0x3f | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** Sends a completion, once more if the answer was lost: the same request ID never completes a second time. */
async function send(api: Api, task: Task, request_id: string): Promise<TaskCompletion> {
  const post = () => api.call<TaskCompletion>("POST", "tasks/" + task.id + "/complete", { request_id, expected_updated_at: task.updated_at });
  try { return await post(); } catch (error) {
    if ((status(error) ?? 500) < 500) throw error;
    return post();
  }
}

/** Completes a subtask along with its parent. False if another device finished, moved or deleted it meanwhile, as in the app. */
async function carry(api: Api, child: Task, request_id: string): Promise<boolean> {
  try { await send(api, child, request_id); } catch (error) {
    if (status(error) === 404) return false;
    if (status(error) !== 409) throw error;
    const fresh = await api.call<Task>("GET", "tasks/" + child.id);
    if (fresh.completed_at || fresh.due_at !== child.due_at) return false;
    await send(api, fresh, request_id);
  }
  return true;
}

/** Every open task under `id`, or for a repeating checklist its direct completed subtasks. */
async function family(api: Api, task: Task): Promise<Task[]> {
  const under = (id: string) => api.all<Task>("tasks?parent_task_id=" + id, Infinity);
  if (task.recurrence_rule) return (await under(task.id)).filter(child => child.completed_at);
  const found: Task[] = [];
  for (let parents = [task.id]; parents.length;) {
    const level: Task[] = [];
    for (let i = 0; i < parents.length; i += 20) level.push(...(await Promise.all(parents.slice(i, i + 20).map(under))).flat());
    const open = level.filter(child => !child.completed_at);
    found.push(...open);
    parents = open.map(child => child.id);
  }
  return found;
}

/**
 * Completes a task the way the app does (completionPlan). The task itself goes last and its subtasks from the deepest
 * up, so whatever stops this halfway leaves it open, with every unfinished subtask still in reach of a second call.
 */
export async function completeWithSubtasks(api: Api, id: string): Promise<Completed> {
  const task = await api.call<Task>("GET", "tasks/" + id);
  if (task.completed_at) throw new CompletionFailure("This task is already completed. Nothing was changed.");
  const rows = await family(api, task);
  const { complete, reopen } = completionPlan([task], rows.filter(row => !row.completed_at), rows.filter(row => row.completed_at));
  const carried = complete.slice(1).reverse();
  let count = 0, tried = 0;
  const again = " Call complete_task again with the same task_id to finish.";
  try {
    for (const child of reopen) {
      tried++;
      await api.call("POST", "tasks/" + child.id + "/reopen").catch(error => { if (status(error) !== 404) throw error; });
      count++;
    }
    for (const child of carried) {
      tried++;
      // Tied to this state of the parent: a repeating subtask that already moved on is not moved on again by a second call.
      if (await carry(api, child, await requestId([task.id, task.updated_at, child.id]))) count++;
    }
  } catch (error) {
    throw new CompletionFailure("Stopped halfway: " + (reopen.length
      ? count + " of " + reopen.length + " subtasks were unchecked for the next round and the task itself has not moved to its next date."
      : count + " of " + carried.length + " open subtasks were completed and the task itself is still open.")
      + " Subtask " + tried + " failed (" + reason(error) + ")." + again);
  }
  const done = (row: Task): Completed => ({ task: row, subtasks_completed: carried.length ? count : 0, subtasks_reset: reopen.length ? count : 0 });
  const before = !count ? "" : reopen.length ? " " + count + " subtasks were already unchecked for the next round."
    : " " + count + " open subtasks were already completed.";
  try { return done((await send(api, task, await requestId([task.id, task.updated_at]))).task); } catch (error) {
    if ((status(error) ?? 500) < 500) {
      if (!count) throw error;
      throw new CompletionFailure("Stopped halfway: the task itself was not completed (" + reason(error) + ")." + before
        + " It may have changed on another device: read it with list_tasks, then call complete_task again only if it is still to be done.");
    }
    const fresh = await api.call<Task>("GET", "tasks/" + id).catch(() => null);
    if (fresh?.completed_at) return done(fresh);
    if (fresh?.updated_at === task.updated_at) {
      throw new CompletionFailure("The task itself was not completed (" + reason(error) + ")." + before + again);
    }
    throw new CompletionFailure("It is not certain whether the task was completed (" + reason(error) + ")." + before
      + " Read it with list_tasks before calling again: a repeating task that already moved to its next date must not be completed twice.");
  }
}
