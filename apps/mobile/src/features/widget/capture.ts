import { createOnce, finishTags, type TagProgress } from '../../data/taskCreate.ts';
import { ApiFailure, MutationAbortedError } from '../../lib/apiErrors.ts';
import type { Project, Tag, TaskInput } from '../../lib/shared.ts';
import { attachCheck, inferTaskKind, isHiddenTag, resolveTag, tagKey, type TaskKind } from '../tasks/taskKind.ts';
import { kindCopy } from '../tasks/taskKindCopy.ts';

export type Capture = TagProgress & { id: string; created?: boolean; taskKind?: TaskKind; project?: Pick<Project, 'id' | 'name'> | null };
export type Repair = { id: string; title: string; owner?: string };
type Tags = { tags(): Promise<Tag[]>; createTag(name: string): Promise<Tag>; attachTag(id: string, tag: string): Promise<void> };

/** A failure worth trying again later: no connection, the server busy or down, or the session briefly expired. */
export function retryable(error: unknown): boolean {
  if (!(error instanceof ApiFailure)) return true;
  return error.status >= 500 || error.status === 401 || error.status === 408 || error.status === 429;
}

/** Settings that cannot be parsed never will be: such a list has no default, and the adds behind this one go on. */
function checksByDefault(raw: string | null, projectId: string): boolean {
  try {
    return !!raw && JSON.parse(raw)?.[projectId]?.checkOnlyDefault === true;
  } catch {
    return false;
  }
}

export function repairNotice<T extends { notice?: string | null; repairs?: Repair[] }>(snapshot: T) {
  const repair = snapshot.repairs?.[0];
  return repair ? { ...snapshot, notice: kindCopy.repair(repair.title) } : snapshot;
}

export async function repairCheck(api: Tags, id: string, guard: () => Promise<void>) {
  await guard();
  const tags = await api.tags();
  await guard();
  await attachCheck(id, async name => tags.find(t => isHiddenTag(t.name)) ?? resolveTag(name, api, () => true),
    async (task, tag) => { await guard(); await api.attachTag(task, tag); }, () => true);
  await guard();
}

export async function captureTask(item: Capture, input: TaskInput, project: string | null, names: string[],
  api: Parameters<typeof createOnce>[0] & Tags & { projects(): Promise<Project[]> },
  metadata: () => Promise<string | null>, current: () => Promise<boolean>, checkpoint: () => Promise<void>,
  warn: (repair: Repair) => Promise<void>, refusedTag?: () => void) {
  const guard = async () => { if (!await current()) throw new MutationAbortedError(); };
  await guard();
  if (item.project === undefined) {
    // Failed lookup is unresolved, never an empty project list.
    item.project = project ? (await api.projects()).find(p => p.name.toLowerCase() === project.toLowerCase()) ?? null : null;
  }
  if (!item.taskKind) {
    const listDefault = !!item.project && checksByDefault(await metadata(), item.project.id);
    item.taskKind = inferTaskKind({ listDefault, timed: !!input.due_at && !input.all_day, durationMinutes: input.duration_minutes ?? null });
  }
  await guard();
  await checkpoint();
  await guard();
  const result = await createOnce(api, { ...input, id: item.id, kind: item.taskKind,
    ...(item.project ? { project_id: item.project.id } : {}) }, item.created).catch(error => {
    // Only a read of the acknowledged ID can prove deletion. A tag 404 is different.
    if (item.created && error instanceof ApiFailure && error.status === 404 && error.code === 'NOT_FOUND') return null;
    throw error;
  });
  if (!result) return null;
  const { task, repair } = result;
  await guard();
  item.id = task.id;
  item.created = true;
  item.remainingTags ??= names.filter(name => !isHiddenTag(name));
  await checkpoint();
  await guard();
  if (repair) await warn({ id: task.id, title: task.title });
  const pending = item.remainingTags;
  if (pending.length) {
    await guard();
    const tags = await api.tags();
    await finishTags(item, pending, async name => {
      await guard();
      try {
        const tag = tags.find(t => tagKey(t.name) === tagKey(name)) ?? await resolveTag(name, api, () => true);
        await guard();
        await api.attachTag(task.id, tag.id);
      } catch (error) {
        // Refused for good, such as a name that is too long: leave this tag out instead of asking forever.
        if (retryable(error)) throw error;
        refusedTag?.();
      }
      await guard();
    }, checkpoint);
  }
  return task;
}

type OwnedCapture = Capture & { owner?: string; at: string };
export type CaptureOutcome = 'done' | 'retry' | 'tags' | 'dropped' | 'invalid';

export function checkpointCapture<T extends OwnedCapture>(queue: T[], item: T) {
  const index = queue.findIndex(q => q.owner === item.owner && q.id === item.id && q.at === item.at);
  if (index < 0) throw new MutationAbortedError();
  // A fresh tap and a background drain may have read the same earlier checkpoint.
  const saved = queue[index];
  if (saved.created && (!item.created || (saved.remainingTags?.length ?? Infinity) < (item.remainingTags?.length ?? Infinity))) {
    throw new MutationAbortedError();
  }
  queue[index] = item;
  return queue;
}

export async function drainCaptures<T extends OwnedCapture>(
  account: () => Promise<string | null>, read: () => Promise<T[]>,
  send: (item: T) => Promise<CaptureOutcome>, remove: (owner: string, ids: Set<string>) => Promise<void>,
) {
  const owner = await account();
  if (!owner) return;
  const items = await read();
  const settled = new Set<string>();
  for (const item of items) {
    if (owner !== await account()) return;
    // A pre-upgrade record with no owner cannot safely be attributed to the current account.
    if (item?.owner !== owner || typeof item.id !== 'string') continue;
    if (!Number.isFinite(Date.parse(item.at))) continue;
    const outcome = await send(item).catch(() => 'retry' as const);
    if (owner !== await account()) return;
    if (outcome === 'retry') break;
    if (outcome === 'done' || outcome === 'dropped') settled.add(item.id);
  }
  if (settled.size && owner === await account()) await remove(owner, settled);
}
