import { createOnce, finishTags, type TagProgress } from '../../data/taskCreate.ts';
import { MutationAbortedError } from '../../lib/apiErrors.ts';
import type { Project, Tag, TaskInput } from '../../lib/shared.ts';
import { attachCheck, inferTaskKind, isHiddenTag, resolveTag, type TaskKind } from '../tasks/taskKind.ts';
import { kindCopy } from '../tasks/taskKindCopy.ts';

export type Capture = TagProgress & { id: string; created?: boolean; taskKind?: TaskKind; project?: Pick<Project, 'id' | 'name'> | null };
export type Repair = { id: string; title: string };
type Tags = { tags(): Promise<Tag[]>; createTag(name: string): Promise<Tag>; attachTag(id: string, tag: string): Promise<void> };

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
  warn: (repair: Repair) => Promise<void>) {
  const guard = async () => { if (!await current()) throw new MutationAbortedError(); };
  await guard();
  if (item.project === undefined) {
    // Failed lookup is unresolved, never an empty project list.
    item.project = project ? (await api.projects()).find(p => p.name.toLowerCase() === project.toLowerCase()) ?? null : null;
  }
  if (!item.taskKind) {
    const raw = item.project && await metadata();
    const listDefault = !!item.project && !!raw && JSON.parse(raw)?.[item.project.id]?.checkOnlyDefault === true;
    item.taskKind = inferTaskKind({ listDefault, timed: !!input.due_at && !input.all_day, durationMinutes: input.duration_minutes ?? null });
  }
  await guard();
  await checkpoint();
  await guard();
  const { task, repair } = await createOnce(api, { ...input, id: item.id, kind: item.taskKind,
    ...(item.project ? { project_id: item.project.id } : {}) }, item.created);
  await guard();
  item.created = true;
  if (repair) await warn({ id: task.id, title: task.title });
  const pending = item.remainingTags ?? names;
  if (pending.length) {
    await guard();
    const tags = await api.tags();
    await finishTags(item, pending, async name => {
      await guard();
      const tag = tags.find(t => t.name.toLowerCase() === name.toLowerCase()) ?? await resolveTag(name, api, () => true);
      await guard();
      await api.attachTag(task.id, tag.id);
      await guard();
    }, checkpoint);
  }
  return task;
}
