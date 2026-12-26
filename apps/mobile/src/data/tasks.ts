import { knownById, type OverdueChange, overduePlan, taskVersion, unchanged } from '@/features/tasks/overdueDelete';
import { saveNote, wroteLines } from '@/features/tasks/noteSave';
import { type ListLook, listChecks, patchProjectMeta, projectMetaReady, resolvedListChecks } from '@/features/tasks/projectMeta';
import { forgetTaskApps } from '@/features/appLink/taskApps';
import { attachCheck, CHECK_ONLY_TAG, completedRows, isHiddenTag, type KindChange, reopenedTask, resolveTag, tagKey, type TaskKind, visibleTags } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { ApiFailure, shouldRetryWrite } from '@/lib/apiErrors';
import { CancelledError, type Mutation, skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { type CompletionArchive, historyKey, withArchivedDay } from '@/features/backup/offlineHistory';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { completionDismissKey, repeatedOccurrence, useDismissedCompletions } from '@/features/tasks/dismissedCompletions';
import { api, rejectsField } from '@/lib/api';
import { deviceTimeZone, logicalDayStart, logicalToday, parsedDue, sameInstant, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';
import {
  movedOccurrenceSlot, nextOccurrence, occurrenceFloor, type Project, type Section, type SectionInput, type SectionPatch,
  type CompleteTaskInput, type Tag, type Task, type TaskCompletion, type TaskInput, type TaskPatch, type TaskTag, type User,
} from '@/lib/shared';
import type { SubtaskProgress } from '@/lib/smart';

import { type AccountWrite, accountWrite } from './accountWrite';
import { createCompletedList } from './completedList';
import { createOnce, finishTags, initialKind, resolveNamedList, type TagProgress } from './taskCreate';
import { checkpointWrites, claimedAccountId, flushPersistedClient, hold, queryClient, settle } from './client';
import { keys, writes } from './keys';
import {
  applyOptimisticTaskPatch, applyOptimisticTaskTags, hasOtherPendingTaskMutation, logicalDayWindow, mutationTargetsTask, nextDueAfterCompleteWith,
} from './optimistic';
import { isOverdue, planOverdueMove, rescheduledOccurrence, rescheduledOverdueFields } from './overdue';
import { type BatchLine, rejectedLine, type RejectedLine, rejectedNote, withRejectedNote } from './quickBatch';
import { withDescendants, withOpenDescendants } from './taskTree';

const scheduleEngine = { occurrenceFloor, nextOccurrence };

export function nextDueAfterComplete(task: Task, completedAt?: string): string | null {
  return nextDueAfterCompleteWith(task, scheduleEngine, completedAt);
}

// One shared scope makes every write run in the order the user made it, online or after a reconnect.
const scope = { id: 'dayframe-writes' };
const editTasks = (edit: (tasks: Task[]) => Task[]) =>
  queryClient.setQueryData<Task[]>(keys.tasks, (tasks) => (tasks ? edit(tasks) : tasks));
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** True when another queued/in-flight mutation targets `taskId`, so this `onSuccess` must not clobber newer optimistic edits. */
function hasPendingTaskWrite(taskId: string): boolean {
  if (queryClient.isMutating({ mutationKey: ['write'] }) <= 1) return false;
  const mutations = queryClient.getMutationCache().getAll().map((mutation) => ({
    mutationKey: mutation.options.mutationKey,
    status: mutation.state.status,
    variables: mutation.state.variables,
  }));
  return hasOtherPendingTaskMutation(mutations, taskId);
}

async function ensureProject(name: string, { api, current }: AccountWrite): Promise<Project> {
  const find = (list: Project[] | undefined) => list?.find((project) => sameName(project.name, name));
  const cached = find(queryClient.getQueryData<Project[]>(keys.projects));
  if (cached) return cached;
  try {
    const created = await api.createProject({ name });
    current();
    queryClient.setQueryData<Project[]>(keys.projects, (list) => [...(list ?? []), created]);
    return created;
  } catch (error) {
    // Another device (or an earlier retry) created it first.
    const existing = error instanceof ApiFailure && error.status === 409 ? find(await api.projects()) : undefined;
    if (!existing) throw error;
    return existing;
  }
}

async function ensureTag(name: string, { api, current }: AccountWrite): Promise<Tag> {
  const find = (list: Tag[] | undefined) => list?.find(tag => tagKey(tag.name) === tagKey(name));
  const cached = find(queryClient.getQueryData<Tag[]>(keys.tags));
  if (cached) return cached;
  const tag = await resolveTag(name, api, current);
  current();
  queryClient.setQueryData<Tag[]>(keys.tags, list => list && [...list.filter(item => item.id !== tag.id), tag]);
  return tag;
}

function validateTag(name: string) {
  if (isHiddenTag(name)) throw new ApiFailure(400, 'INVALID_INPUT', kindCopy.reserved);
}
function validateTagIds(ids: string[]) {
  const tags = queryClient.getQueryData<Tag[]>(keys.tags);
  for (const tag of tags ?? []) if (ids.includes(tag.id)) validateTag(tag.name);
}

/**
 * A confirmed kind on every cached copy of the task. Completing it while the change was in flight had already copied the
 * old kind to the completed lists and the day's history, where undo and an offline backup would pick it up again.
 * Only the rows change: their freshness still decides which copy is the newest and what is fetched again.
 */
function confirmKind(taskId: string, kind: TaskKind | undefined, draftsOnly = false) {
  if (!draftsOnly) completedList.setKind(taskId, kind);
  const stale = (task: Task) => task.id === taskId && task.kind !== kind && !(draftsOnly && task.user_id);
  const edit = <T>(key: readonly unknown[], hit: (row: T) => boolean, change: (row: T) => T) => {
    for (const query of queryClient.getQueryCache().findAll({ queryKey: key })) {
      const rows = query.state.data as T[] | undefined;
      if (rows?.some(hit)) query.setState({ data: rows.map(row => (hit(row) ? change(row) : row)) });
    }
  };
  for (const key of [keys.tasks, keys.completedTasks]) edit<Task>(key, stale, task => ({ ...task, kind }));
  edit<TaskCompletion>(keys.done, row => stale(row.task), row => ({ ...row, task: { ...row.task, kind } }));
}

async function writeKind({ taskId, kind }: KindChange) {
  const write = accountWrite();
  const { api, current } = write;
  await hold(keys.tasks, keys.tags, keys.taskTags);
  current();
  const change: SetTaskTagsVars = { taskId, attach: [], detach: [] };
  if (kind === 'check') {
    change.attach.push(await attachCheck(taskId, name => ensureTag(name, write), api.attachTag, current));
  } else {
    // Re-read on removal: another device may have created the tag since our last fetch.
    for (const tag of await api.tags()) {
      if (!isHiddenTag(tag.name)) continue;
      current();
      await api.detachTag(taskId, tag.id);
      change.detach.push(tag.id);
    }
  }
  current();
  confirmKind(taskId, kind);
  queryClient.setQueryData<TaskTag[]>(keys.taskTags, links => links && applyOptimisticTaskTags(links, change));
}

/**
 * Queued as a tag edit that changes no tag. A build without 집중/체크만 (an OTA rollback) runs it as that and goes on;
 * a key it does not know would never finish and hold up every write behind it.
 */
export function setTaskKind(taskId: string, kind: TaskKind) {
  const mutation = queryClient.getMutationCache().build<void, Error, SetTaskTagsVars, unknown>(queryClient, {
    mutationKey: writes.setTaskTags, scope,
  });
  void mutation.execute({ taskId, attach: [], detach: [], kind }).catch(() => {}); // shared mutation error UI
}

export interface CreateTaskVars extends TagProgress {
  id: string;
  input: Omit<TaskInput, 'id'>;
  /** Names from quick entry; missing projects and tags are created on save. */
  projectName?: string | null;
  tagNames?: string[];
  taskKind?: TaskKind;
  created?: boolean;
  batchLine?: BatchLine;
  /** The task whose place this copy takes (분리, 묶기), deleted once the copies are made. A refused copy keeps it. */
  copyOf?: string;
  /** The task whose note this copy carries on. It is looked up when the copy is made: another device may have written there. */
  notesOf?: string;
  /** How that task looked here when it was copied (`copiedLook`). */
  look?: string;
}

/** What becomes of an original's own alerts and links (tasks/pendingDeletes). `copies` names the copy of each original. */
interface CopyListener {
  /** A copy was refused, so `id` stays, also when its delete still waits behind the undo toast. */
  refused(id: string, copies: ReadonlyMap<string, string>): void;
  replaced(gone: readonly string[], copies: ReadonlyMap<string, string>): void;
}
let copyListener: CopyListener = { refused() {}, replaced() {} };
export const whenCopied = (listener: CopyListener) => { copyListener = listener; };

/**
 * Takes a queued delete out of the queue, and off the disk, without sending it. It ends as done, since whoever waits
 * for the queue (`resumeWrites`) would otherwise wait for it until the app is closed.
 */
function dropDelete(mutation: Mutation) {
  queryClient.getMutationCache().remove(mutation);
  mutation.setOptions({
    ...mutation.options, scope: undefined, mutationFn: async () => undefined,
    onMutate: undefined, onSuccess: undefined, onSettled: undefined,
  });
  void mutation.continue().catch(() => {});
}

function keepOriginal(id: string) {
  const copies = copiesOf(id);
  forgetCopies(row => row.root === id);
  const cache = queryClient.getMutationCache();
  // The copies still to be made have nothing to bring later: from here on the original's note is its own.
  for (const mutation of cache.findAll({ mutationKey: writes.createTask, status: 'pending' })) {
    const vars = mutation.state.variables as CreateTaskVars;
    if (vars.copyOf !== id) continue;
    delete vars.copyOf;
    if (vars.notesOf) copies.set(vars.notesOf, vars.id);
  }
  for (const mutation of cache.findAll({ mutationKey: writes.deleteTask, status: 'pending' })) {
    if (mutation.state.variables === id) dropDelete(mutation);
  }
  unhideTasks(openFamily(id));
  copyListener.refused(id, copies);
}

queryClient.setQueryDefaults(keys.rejectedQuickAdds, { gcTime: Infinity, queryFn: skipToken });
queryClient.setQueryDefaults(keys.copiedNotes, { gcTime: Infinity, queryFn: skipToken });

/** The note `copy` was made with, of a task that is deleted with `root`. Kept until that delete, or the copy's. */
interface CopiedNote {
  copy: string; of: string; root: string; notes: string;
  /** What the copy stands under. */
  parent?: string | null;
  look?: string;
  /** The finished subtasks the original had: they are not copied, and go with it. */
  finished?: string[];
}
const copiedNotes = () => queryClient.getQueryData<CopiedNote[]>(keys.copiedNotes) ?? [];
const copiesOf = (root: string) => new Map(copiedNotes().filter(row => row.root === root).map(row => [row.of, row.copy]));
/** The copies deleted with this task: itself, or beneath it. */
function copiesUnder(id: string) {
  const rows = copiedNotes(), family = withDescendants(rows.map(row => ({ id: row.copy, parent_task_id: row.parent ?? null })), id);
  return rows.filter(row => family.has(row.copy));
}
function forgetCopies(gone: (row: CopiedNote) => boolean) {
  const rows = copiedNotes(), kept = rows.filter(row => !gone(row));
  if (kept.length !== rows.length) queryClient.setQueryData<CopiedNote[]>(keys.copiedNotes, kept);
}

/** What a copy takes over from its original, and whether that is done, in a form that differs only when they do. */
const copiedLook = (task: Task) => JSON.stringify([
  task.title.trim(), task.priority, task.due_at && Date.parse(task.due_at), !!task.due_at && task.all_day,
  task.recurrence_rule || null, task.recurrence_rule ? task.recurrence_mode : null, task.duration_minutes ?? null, !!task.completed_at,
]);

/** The task as the server has it, or undefined when it is deleted. */
async function taskThere(id: string, { api, current }: AccountWrite): Promise<Task | undefined> {
  try {
    const task = await api.task(id);
    current();
    return task;
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 404) return undefined;
    throw error;
  }
}

/** Every task beneath this one as the server has it, or only those reached through finished ones. */
async function tasksBeneath(id: string, { api, current }: AccountWrite, finishedOnly = false): Promise<Map<string, Task>> {
  const found = new Map<string, Task>();
  for (let level = [id]; level.length;) {
    const next = (await api.subtasks(level)).filter(task => !found.has(task.id));
    current();
    for (const task of next) found.set(task.id, task);
    level = next.filter(task => !finishedOnly || task.completed_at).map(task => task.id);
  }
  return found;
}

/**
 * Gives a copy its original's note of now. What was written here went out before the copy, so it is in there. Looked up
 * once and kept with the write: sent again, the copy has the same text, and what came later follows at the delete.
 */
async function takeNote(vars: CreateTaskVars, write: AccountWrite) {
  const of = vars.notesOf;
  if (!of) return;
  const root = vars.copyOf;
  const [original, beneath] = await Promise.all([taskThere(of, write), root ? tasksBeneath(of, write, true) : undefined]);
  if (original) vars.input = { ...vars.input, notes: original.notes };
  if (original && root && beneath) {
    queryClient.setQueryData<CopiedNote[]>(keys.copiedNotes, rows => [...(rows ?? []).filter(row => row.copy !== vars.id), {
      copy: vars.id, of, root, notes: original.notes ?? '', parent: vars.input.parent_task_id, look: vars.look ?? copiedLook(original),
      finished: [...beneath.values()].filter(task => task.completed_at).map(task => task.id),
    }]);
  }
  delete vars.notesOf;
  await checkpointWrites();
  write.current();
}

/**
 * A copy that was there already may hold another text than the one just looked up: made in an earlier run that ended
 * before it could save what it took. Nothing is known then of what the two notes have in common, so both are kept.
 */
async function checkCopy(copy: Task) {
  const row = copiedNotes().find(item => item.copy === copy.id);
  if (!row?.notes || row.notes === (copy.notes ?? '')) return;
  queryClient.setQueryData<CopiedNote[]>(keys.copiedNotes, rows => rows?.map(item => (item === row ? { ...row, notes: '' } : item)));
  await checkpointWrites();
}

/** Brings what was written since the copy was made from one of the two tasks to the other, before the first is deleted. */
async function carryNotes(rows: CopiedNote[], from: 'of' | 'copy', to: 'of' | 'copy', there: Map<string, Task>, write: AccountWrite) {
  for (const { copy, notes: before, ...row } of rows) {
    const ids = { ...row, copy }, task = there.get(ids[from]), notes = task?.notes ?? '';
    if (!task || notes === before) continue;
    let refused = false;
    await mergeNote(ids[to], before, notes, write).catch(error => {
      // The other one is gone or full. The writing is set aside, so the delete need not wait for ever.
      if (!(error instanceof ApiFailure) || shouldRetryWrite(error)) throw error;
      write.current();
      keepNote(error, ids[to], before, notes, task.title);
      refused = true;
    });
    queryClient.setQueryData<CopiedNote[]>(keys.copiedNotes, now => now?.map(item => (item.copy === copy ? { ...item, notes } : item)));
    if (!refused) continue;
    // After the delete this is the only place that has it.
    await checkpointWrites();
    write.current();
  }
}

async function familyThere(id: string, write: AccountWrite): Promise<Map<string, Task>> {
  const [task, family] = await Promise.all([taskThere(id, write), tasksBeneath(id, write)]);
  return task ? family.set(id, task) : family;
}

/** Whether all of an original is in its copies: no subtask was added, and nothing changed or finished, elsewhere. */
function allCopied(rows: CopiedNote[], there: Map<string, Task>) {
  // Copied by a version that did not note it down.
  if (rows.some(row => !row.finished)) return true;
  const copied = new Map(rows.map(row => [row.of, row.look])), finished = new Set(rows.flatMap(row => row.finished ?? []));
  return [...there.values()].every(task =>
    (copied.has(task.id) ? copied.get(task.id) === copiedLook(task) : !!task.completed_at && finished.has(task.id)));
}

/** Before a task goes for good: its new writing is made safe where it was split or taken back. False when it has to stay. */
async function readyToDelete(id: string): Promise<boolean> {
  const originals = copiedNotes().filter(row => row.root === id), copies = copiesUnder(id);
  if (!originals.length && !copies.length) return true;
  const write = accountWrite();
  const there = await familyThere(id, write);
  if (originals.length && !allCopied(originals, there)) return false;
  await carryNotes(originals, 'of', 'copy', there, write);
  // 실행 취소 deletes the copies, perhaps with something written on them while its toast stood.
  await carryNotes(copies, 'copy', 'of', there, write);
  return true;
}

export function useRejectedQuickAdds() {
  return useQuery<RejectedLine[]>({ queryKey: keys.rejectedQuickAdds, queryFn: skipToken }).data;
}

export function dismissRejectedLine(id: string) {
  queryClient.setQueryData<RejectedLine[]>(keys.rejectedQuickAdds, rows => rows?.filter(row => row.id !== id));
}

/** Discard is reversible. Successfully resubmitting a draft just removes the old entry. */
export function discardRejectedLine(row: RejectedLine) {
  const owner = claimedAccountId();
  dismissRejectedLine(row.id);
  void flushPersistedClient();
  showToast('추가하지 못한 항목을 지웠어요.', {
    actionLabel: '실행 취소',
    onAction: () => {
      if (!owner || owner !== claimedAccountId()) return;
      queryClient.setQueryData<RejectedLine[]>(keys.rejectedQuickAdds, rows =>
        rows?.some(item => item.id === row.id) ? rows : [row, ...(rows ?? [])]);
      void flushPersistedClient();
    },
  });
}

/** Files the draft in the list its create will use, unless it was moved since: a backup has the row, not the queue. */
function fileDraft({ id, input }: CreateTaskVars) {
  const moved = queryClient.getMutationCache().findAll({ mutationKey: writes.updateTask, status: 'pending' }).some(m => {
    const update = m.state.variables as UpdateTaskVars;
    return update.id === id && 'project_id' in update.patch;
  });
  if (moved) return;
  editTasks(rows => rows.map(row => (row.id === id && !row.user_id && !row.project_id
    ? { ...row, project_id: input.project_id ?? null } : row)));
}

async function postTask(vars: CreateTaskVars, write: AccountWrite) {
  const { api, current } = write;
  if (vars.created) return { task: await api.task(vars.id), repair: false };
  await takeNote(vars, write);
  await resolveNamedList(vars, name => ensureProject(name, write), resolvedListChecks, async () => {
    current();
    fileDraft(vars);
    await checkpointWrites();
  });
  current();
  const kind = vars.taskKind ?? (vars.tagNames?.some(isHiddenTag) ? 'check' : undefined);
  const made = await createOnce(api, { ...vars.input, id: vars.id, kind });
  current();
  if (vars.copyOf) await checkCopy(made.task);
  return made;
}

queryClient.setMutationDefaults(writes.createTask, {
  scope,
  mutationFn: async (vars: CreateTaskVars) => {
    const owner = claimedAccountId();
    const write = accountWrite();
    const { api, current } = write;
    const { task, repair } = await postTask(vars, write).catch(error => {
      if (vars.copyOf && !vars.created && !shouldRetryWrite(error)) keepOriginal(vars.copyOf);
      const row = !vars.created && rejectedLine(error, vars);
      if (row && owner === claimedAccountId()) {
        queryClient.setQueryData<RejectedLine[]>(keys.rejectedQuickAdds, rows => [
          ...(rows ?? []).filter(item => item.id !== row.id), row,
        ]);
      }
      throw error;
    });
    // A rejected tag does not mean the task itself failed. Never offer a second copy of it.
    current();
    // From this point, pending ordinary tags have no say in classification. In
    // particular a replay may have just read another device's newer explicit choice.
    vars.created = true;
    vars.remainingTags ??= (vars.tagNames ?? []).filter(name => !isHiddenTag(name));
    confirmKind(task.id, task.kind, true);
    if (vars.remainingTags.length) await checkpointWrites();
    current();
    if (repair) {
      showToast(kindCopy.repair(task.title), {
        actionLabel: kindCopy.retry, onAction: () => {
          if (owner === claimedAccountId()) setTaskKind(task.id, 'check');
        },
      });
    }
    await finishTags(vars, vars.tagNames ?? [], async name => {
      current();
      const tag = await ensureTag(name, write);
      await api.attachTag(task.id, tag.id);
      current();
    }, checkpointWrites);
    return task;
  },
  onMutate: async (vars: CreateTaskVars) => {
    await hold(keys.tasks);
    const original = vars.notesOf && queryClient.getQueryData<Task[]>(keys.tasks)?.find(task => task.id === vars.notesOf);
    if (original) vars.look = copiedLook(original);
    const now = new Date().toISOString();
    const { input } = vars;
    const project = vars.projectName
      ? queryClient.getQueryData<Project[]>(keys.projects)?.find((item) => sameName(item.name, vars.projectName!))
      : undefined;
    const draft: Task = {
      id: vars.id, kind: vars.taskKind, user_id: '', created_at: now, updated_at: now, completed_at: null,
      project_id: input.project_id ?? project?.id ?? null, section_id: input.section_id ?? null,
      parent_task_id: input.parent_task_id ?? null, title: input.title, notes: input.notes ?? null,
      priority: input.priority ?? 4, position: input.position ?? 0, due_at: input.due_at ?? null,
      all_day: input.all_day ?? false,
      timezone: input.timezone ?? queryClient.getQueryData<User>(keys.me)?.timezone ?? deviceTimeZone(),
      recurrence_rule: input.recurrence_rule ?? null,
      recurrence_mode: input.recurrence_rule ? (input.recurrence_mode ?? 'schedule') : 'schedule',
      recurrence_anchor_at: input.recurrence_rule ? input.due_at ?? null : null,
      recurrence_local_time: input.recurrence_local_time ?? null,
      occurrence_at: null,
      duration_minutes: input.duration_minutes ?? null,
    };
    editTasks((tasks) => [...tasks.filter((task) => task.id !== vars.id), draft]);
  },
  onSuccess: (task: Task) => {
    if (hasPendingTaskWrite(task.id)) return;
    editTasks(tasks => tasks.map(item => item.id === task.id && !item.user_id ? task : item));
  },
  onSettled: () => settle(keys.tasks, keys.taskTags, keys.projects, keys.tags),
});

export interface UpdateTaskVars {
  id: string;
  patch: TaskPatch;
  /** The text `patch.notes` was made from. With it, what another device wrote there meanwhile is kept. */
  notesFrom?: string;
}

async function sendTaskUpdate({ id, patch, notesFrom }: UpdateTaskVars): Promise<Task> {
  if (notesFrom === undefined || !('notes' in patch) || patch.notes === undefined) return api.updateTask(id, patch);
  const write = accountWrite();
  const { notes, ...rest } = patch;
  const saveRest = Object.keys(rest).length ? () => write.api.updateTask(id, rest) : undefined;
  let saved: Task;
  try {
    saved = await mergeNote(id, notesFrom, notes ?? '', write);
  } catch (error) {
    if (!(error instanceof ApiFailure) || shouldRetryWrite(error)) throw error;
    // The rest of the edit has nothing to do with the note. While it can't be sent, all of it waits in the queue.
    if (saveRest && error.status !== 404) {
      await saveRest().catch(other => { if (!(other instanceof ApiFailure) || shouldRetryWrite(other)) throw other; });
    }
    write.current();
    keepNote(error, id, notesFrom, notes ?? '', patch.title);
    throw error;
  }
  return saveRest ? saveRest() : saved;
}

const mergeNote = (id: string, from: string, notes: string, { api: account, current }: AccountWrite) => saveNote({
  read: () => account.task(id), write: (text, at) => account.updateNoteAt(id, text, at),
  force: text => account.updateTask(id, { notes: text }), current,
}, from, notes);

/** A text no retry can save (the to-do is gone, or both devices' texts don't fit in one) waits with the lines that could not be added. */
function keepNote(error: unknown, id: string, from: string, notes: string, title?: string) {
  if (!wroteLines(from, notes)) return;
  const task = [...completedRows(queryClient), ...queryClient.getQueryData<Task[]>(keys.tasks) ?? []].findLast(item => item.id === id);
  const row = rejectedNote(error, { id: uuid(), notes, title: title ?? task?.title, projectId: task?.project_id });
  if (row) queryClient.setQueryData<RejectedLine[]>(keys.rejectedQuickAdds, rows => withRejectedNote(rows ?? [], id, from, row));
}

queryClient.setMutationDefaults(writes.updateTask, {
  scope,
  mutationFn: async (vars: UpdateTaskVars, { meta }) => {
    if (meta?.overdue && !await verified(meta)) return null;
    return sendTaskUpdate(vars);
  },
  onMutate: async (vars: UpdateTaskVars, { meta }) => {
    if (meta?.overdue) return;
    await hold(keys.tasks);
    // Mirrors the server: a one-time move remembers the slot it left; any other schedule edit starts afresh.
    editTasks((tasks) => tasks.map((task) => (task.id === vars.id ? applyOptimisticTaskPatch(task, vars.patch, movedOccurrenceSlot) : task)));
  },
  onSuccess: (task: Task | null) => {
    if (!task || hasPendingTaskWrite(task.id)) return;
    editTasks((tasks) => tasks.map((item) => (item.id === task.id ? { ...task, kind: item.kind } : item)));
  },
  onSettled: (_data, _error, _vars, _before, { meta }) => {
    if (meta?.overdue) previewOverdue([meta.overdue as OverdueChange], false);
    return settle(keys.tasks);
  },
});

export interface CompleteTaskVars {
  id: string;
  request_id: string;
  expected_updated_at: string;
  /** The occurrence the user checked off, so a stale retry never completes a later one. */
  occurrence_due_at: string | null;
  /** When it was checked off, so a completion that waited offline keeps its own time. Absent in older queued writes. */
  completed_at?: string;
}

queryClient.setMutationDefaults(writes.completeTask, {
  scope,
  mutationFn: async (vars: CompleteTaskVars) => {
    let input: CompleteTaskInput = {
      request_id: vars.request_id, expected_updated_at: vars.expected_updated_at,
      ...(vars.completed_at ? { completed_at: vars.completed_at } : {}),
    };
    // A server that does not know `completed_at` yet rejects it; the completion itself must still land.
    const send = async () => {
      try {
        return await api.completeTask(vars.id, input);
      } catch (error) {
        if (!input.completed_at || !rejectsField(error, 'completed_at')) throw error;
        input = { request_id: input.request_id, expected_updated_at: input.expected_updated_at };
        return api.completeTask(vars.id, input);
      }
    };
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      if (error.status === 404) return null;
      if (error.code !== 'STALE_RESOURCE' && error.code !== 'INVALID_INPUT') throw error;
      // The task changed since it was cached (often our own queued edit). Complete the same occurrence only.
      const fresh = await api.task(vars.id);
      if (fresh.completed_at || !sameInstant(fresh.due_at, vars.occurrence_due_at)) return null;
      input = { ...input, expected_updated_at: fresh.updated_at };
      return send();
    }
  },
  onMutate: async (vars: CompleteTaskVars) => {
    await hold(keys.tasks, keys.completedTasks, keys.done);
    const completedAt = vars.completed_at ?? new Date().toISOString();
    const existing = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === vars.id);
    // Shown under 오늘's 완료됨 at once; the server's list replaces it when the write lands.
    if (existing) {
      queryClient.setQueryData<TaskCompletion[]>(doneKeyFor(completedAt), (list) => list && [
        { task: { ...existing, completed_at: existing.recurrence_rule ? null : completedAt }, completed_at: completedAt, occurrence_due_at: existing.due_at },
        ...list,
      ]);
    }
    const completedOneOff: Task | null = existing && (!existing.recurrence_rule || !existing.recurrence_anchor_at)
      ? { ...existing, completed_at: completedAt } : null;
    editTasks((tasks) => tasks.flatMap((task) => {
      if (task.id !== vars.id) return [task];
      if (!task.recurrence_rule || !task.recurrence_anchor_at) return [];
      const due_at = nextDueAfterComplete(task, completedAt);
      if (!due_at) return [task];
      const mode = task.recurrence_mode ?? 'schedule';
      return [{ ...task, due_at, occurrence_at: null, ...(mode === 'completion' ? { recurrence_anchor_at: due_at } : {}) }];
    }));
    if (completedOneOff) {
      queryClient.setQueryData<Task[]>(keys.completedTasks, (list) => (list
        ? [completedOneOff, ...list.filter((item) => item.id !== completedOneOff.id)]
        : list));
    }
  },
  onSuccess: (result: TaskCompletion | null, vars: CompleteTaskVars) => {
    if (!result) return;
    if (!hasPendingTaskWrite(result.task.id)) {
      if (result.task.completed_at) {
        editTasks((tasks) => tasks.filter((item) => item.id !== result.task.id));
        queryClient.setQueryData<Task[]>(keys.completedTasks, (list) => (list
          ? [{ ...result.task, kind: list.find(t => t.id === result.task.id)?.kind }, ...list.filter((item) => item.id !== result.task.id)]
          : list));
      } else {
        editTasks((tasks) => tasks.map((item) => (item.id === result.task.id ? { ...result.task, kind: item.kind } : item)));
      }
    }
    const optimisticAt = vars.completed_at ?? result.completed_at;
    queryClient.setQueriesData<TaskCompletion[]>({ queryKey: keys.done }, (list) => {
      if (!list) return list;
      let replaced = false;
      const updated = list.map((item) => {
        if (!replaced && item.task.id === result.task.id && sameInstant(item.completed_at, optimisticAt)) {
          replaced = true;
          return { ...result, task: { ...result.task, kind: result.task.kind ?? item.task.kind } };
        }
        return item;
      });
      return updated;
    });
  },
  onSettled: () => settle(keys.tasks, keys.completedTasks, keys.done),
});

queryClient.setMutationDefaults(writes.reopenTask, {
  scope,
  mutationFn: (task: Task) => api.reopenTask(task.id),
  // Put the task back at once; the completion it undoes may still be waiting in the queue.
  onMutate: async (task: Task) => {
    await hold(keys.tasks, keys.completedTasks);
    const reopened = reopenedTask(task, completedRows(queryClient));
    editTasks(tasks => [...tasks.filter(item => item.id !== task.id), reopened]);
    queryClient.setQueryData<Task[]>(keys.completedTasks, (tasks) => tasks?.filter((item) => item.id !== task.id));
  },
  onSuccess: (task: Task) => {
    if (hasPendingTaskWrite(task.id)) return;
    editTasks(tasks => [...tasks.filter(item => item.id !== task.id), {
      ...task, kind: tasks.find(item => item.id === task.id)?.kind,
    }]);
  },
  onSettled: () => settle(keys.tasks, keys.completedTasks, keys.done),
});

// Tasks the user has just deleted are hidden while the "undo" toast is up, and only then deleted.
const hiddenIds = new Set<string>();
const hiddenListeners = new Set<() => void>();
let hiddenVersion = 0;
function setHidden(ids: Iterable<string>, hidden: boolean) {
  for (const id of ids) {
    if (hidden) hiddenIds.add(id);
    else hiddenIds.delete(id);
  }
  hiddenVersion += 1;
  hiddenListeners.forEach((listener) => listener());
}
export const isTaskHidden = (id: string) => hiddenIds.has(id);
export const hideTasks = (ids: Iterable<string>) => setHidden(ids, true);
export const unhideTasks = (ids: Iterable<string>) => setHidden(ids, false);
const getHiddenVersion = () => hiddenVersion;
const subscribeHidden = (listener: () => void) => {
  hiddenListeners.add(listener);
  return () => { hiddenListeners.delete(listener); };
};

// Preview skips without editing the cache. Remember exactly which open tasks each delete hid.
const previews = new Map<string, { change: OverdueChange; hidden: Iterable<string> }>();
export const previewingOverdue = (change: OverdueChange) => previews.get(change.id)?.change === change;

export function previewOverdue(changes: readonly OverdueChange[], show: boolean) {
  const ids: string[] = [];
  for (const change of changes) {
    if (show) previews.set(change.id, { change, hidden: change.next ? [] : openFamily(change.id) });
    const preview = previews.get(change.id);
    if (preview?.change !== change) continue;
    ids.push(...preview.hidden);
    if (!show) previews.delete(change.id);
  }
  setHidden(ids, show);
}

function previewTask(task: Task) {
  const change = previews.get(task.id)?.change;
  return change?.next && taskVersion(task) === change.family[task.id]
    ? { ...task, due_at: change.next, occurrence_at: movedOccurrenceSlot(task, change.next) } : task;
}

// A save stays pending while queued, sending or waiting for a retry. A new child may not be in the list yet.
const relatedIds = (change: OverdueChange) => [...change.above, ...Object.keys(change.family)];
function savingTree(change: OverdueChange, pending: readonly Mutation[], batch?: unknown) {
  const ids = relatedIds(change);
  return pending.some(({ options: { mutationKey, meta }, state }) => {
    if (batch && meta?.overdueBatch === batch) return false;
    if (mutationKey?.[1] === 'task') {
      const v = state.variables as Partial<CreateTaskVars & SetTaskTagsVars> | undefined;
      if ([v?.taskId, v?.copyOf, v?.notesOf, v?.input?.parent_task_id].some(id => id && ids.includes(id))) return true;
    }
    return ids.some(id => mutationTargetsTask({ mutationKey, status: state.status, variables: state.variables }, id));
  });
}

const pendingWrites = () => queryClient.getMutationCache().findAll({ mutationKey: ['write'], status: 'pending' });

/** A retry (including a restored write) must still match the selected tree on the server. */
async function verified(meta: Record<string, unknown>) {
  const change = meta.overdue as OverdueChange;
  const write = accountWrite();
  const there = await familyThere(change.id, write);
  write.current();
  return unchanged(change, there, 'server') && unchanged(change, knownById(taskLists()), 'cache')
    && !savingTree(change, pendingWrites(), meta.overdueBatch);
}

const taskLists = () => ({ open: queryClient.getQueryData<Task[]>(keys.tasks) ?? [], completed: completedRows(queryClient) });

export function selectOverdue(listed: readonly string[], ticked: ReadonlySet<string>) {
  const plan = overduePlan(listed, ticked, { ...taskLists(), now: Temporal.Now.instant(), dayStartHour: dayStartHour() });
  const pending = pendingWrites();
  const selected = [...plan.skip, ...plan.remove];
  const changes = selected.filter(change => !relatedIds(change).some(id => isTaskHidden(id) || previews.has(id)) && !savingTree(change, pending));
  return { changes, left: plan.left + selected.length - changes.length };
}

/** Queue only unchanged trees. The same check runs after a restart, then against fresh rows on every send. */
export function finishOverdue(changes: readonly OverdueChange[]) {
  if (!changes.length) return;
  const known = knownById(taskLists()), overdueBatch = uuid();
  const pending = pendingWrites();
  const cache = queryClient.getMutationCache();
  // A selected parent repeat must advance before its selected children change.
  for (const change of [...changes].sort((a, b) => a.above.length - b.above.length)) {
    if (!unchanged(change, known, 'cache') || savingTree(change, pending)) {
      previewOverdue([change], false);
      continue;
    }
    const { id, due, next } = change;
    const mutationKey = next ? writes.updateTask : writes.deleteTask;
    const vars = next ? { id, patch: { due_at: next, expected_due_at: due, preserve_recurrence: true } } : id;
    const write = cache.build(queryClient, { mutationKey, meta: { overdue: change, overdueBatch } });
    void write.execute(vars).catch(() => {}); // shared write error UI
  }
}

/** `withOpenDescendants` on the lists as they are now. */
export const openFamily = (id: string) =>
  withOpenDescendants(queryClient.getQueryData<Task[]>(keys.tasks) ?? [], queryClient.getQueryData<Task[]>(keys.completedTasks), id);

/** A delete that ended without deleting: the task shows again with the next look at the server. */
const KEPT = 'kept';

function removeCached(removed: Set<string>) {
  editTasks((tasks) => tasks.filter((task) => !removed.has(task.id)));
  // A deleted completed task (and any completed descendants) leaves both completedTasks and done caches immediately.
  queryClient.setQueryData<Task[]>(keys.completedTasks, (tasks) => tasks?.filter((task) => !removed.has(task.id)));
  queryClient.setQueriesData<TaskCompletion[]>(
    { queryKey: keys.done },
    (list) => list?.filter((item) => !removed.has(item.task.id)),
  );
}

queryClient.setMutationDefaults(writes.deleteTask, {
  scope,
  mutationFn: async (id: string, { meta }) => {
    if (!await readyToDelete(id)) return KEPT;
    if (meta?.overdue && !await verified(meta)) return KEPT;
    return api.deleteTask(id);
  },
  onMutate: async (id: string, { meta }) => {
    if (meta?.overdue) return Object.keys((meta.overdue as OverdueChange).family);
    await hold(keys.tasks, keys.completedTasks, keys.done);
    const pool = [
      ...(queryClient.getQueryData<Task[]>(keys.tasks) ?? []),
      ...(queryClient.getQueryData<Task[]>(keys.completedTasks) ?? []),
    ];
    const removed = withDescendants(pool, id);
    removeCached(removed);
    // From here the cache itself no longer holds them; if the delete fails they come back visibly.
    unhideTasks(removed);
    return [...removed];
  },
  onSuccess: (result, id: string, removed, { meta }) => {
    if (result === KEPT) {
      if (meta?.overdue) return;
      showToast('원래 항목이 다른 기기에서 바뀌어 함께 남겨 뒀어요.', { why: 'background' });
      return;
    }
    const gone = removed ?? (meta?.overdue ? Object.keys((meta.overdue as OverdueChange).family) : [id]);
    if (meta?.overdue) removeCached(new Set(gone));
    forgetTaskApps(gone);
    const copies = copiesOf(id);
    if (copies.size || meta?.overdue) copyListener.replaced([...new Set([...gone, ...copies.keys()])], copies);
  },
  onSettled: (_result, _error, id: string, removed, { meta }) => {
    if (meta?.overdue) previewOverdue([meta.overdue as OverdueChange], false);
    // A copy taken back leaves its original as it was. A list read since may have dropped those beneath it from `removed`.
    const gone = new Set([id, ...(removed ?? []), ...copiesUnder(id).map(row => row.copy)]);
    forgetCopies(row => gone.has(row.root) || gone.has(row.copy));
    return settle(keys.tasks, keys.completedTasks, keys.done, keys.taskTags);
  },
});

export type ReorderVars = { id: string; position: number }[];
const REORDER_CONCURRENCY = 5;

queryClient.setMutationDefaults(writes.reorderTasks, {
  scope,
  mutationFn: async (vars: ReorderVars) => {
    for (let i = 0; i < vars.length; i += REORDER_CONCURRENCY) {
      await Promise.all(
        vars.slice(i, i + REORDER_CONCURRENCY).map(({ id, position }) => api.updateTask(id, { position })),
      );
    }
  },
  onMutate: async (vars: ReorderVars) => {
    await hold(keys.tasks);
    const positions = new Map(vars.map((item) => [item.id, item.position]));
    editTasks((tasks) => tasks.map((task) => (positions.has(task.id) ? { ...task, position: positions.get(task.id)! } : task)));
  },
  onSettled: () => settle(keys.tasks),
});

const orderQueues = { projects: { last: Promise.resolve(true), latest: 0 }, sections: { last: Promise.resolve(true), latest: 0 } };

/** Shows a new order of lists or sections at once and saves it after any earlier one. False when saving failed; the server's order is read again. */
export function savePositions(kind: keyof typeof orderQueues, updates: ReorderVars): Promise<boolean> {
  const key = keys[kind];
  const positions = new Map(updates.map((item) => [item.id, item.position]));
  queryClient.setQueryData<(Project | Section)[]>(key, (list) =>
    list?.map((item) => (positions.has(item.id) ? { ...item, position: positions.get(item.id)! } : item)));
  const queue = orderQueues[kind];
  const mine = ++queue.latest;
  queue.last = queue.last.then(async () => {
    let saved = true;
    try {
      // From the last one up: if this stops half way, the rows not reached yet still stand in their order.
      for (const { id, position } of [...updates].sort((x, y) => y.position - x.position)) await (kind === 'projects' ? api.updateProject(id, { position }) : api.updateSection(id, { position }));
    } catch {
      saved = false;
    }
    if (!saved || queue.latest === mine) await queryClient.invalidateQueries({ queryKey: key }).catch(() => undefined);
    return saved;
  });
  return queue.last;
}

const dayStartHour = () => getPersonalPrefs().dayStartHour;

queryClient.setMutationDefaults(writes.rescheduleOverdue, {
  scope,
  // `at` is when it was tapped: a move sent on a later day still moves only what was overdue then, to that day. A write
  // queued by an older build has none.
  mutationFn: async (vars?: { at: number }) => {
    const now = Date.now();
    const plan = planOverdueMove(await api.openTasks(), vars?.at ?? now, dayStartHour(), deviceTimeZone(), now);
    let moved = 0;
    for (const { id, patch } of plan.patches) {
      try {
        await api.updateTask(id, patch);
        moved += 1;
      } catch (error) {
        // Deleted, completed or moved elsewhere since the list was read: nothing left to move.
        if (!(error instanceof ApiFailure && (error.status === 404 || error.status === 409))) throw error;
      }
    }
    const result = plan.useRpc ? await api.rescheduleOverdue() : { count: 0 };
    return { count: result.count + moved };
  },
  onMutate: async (vars?: { at: number }) => {
    await hold(keys.tasks);
    const now = vars?.at ?? Date.now();
    const shift = dayStartHour();
    const plan = planOverdueMove(queryClient.getQueryData<Task[]>(keys.tasks) ?? [], now, shift, deviceTimeZone());
    const patches = new Map(plan.patches.map((item) => [item.id, item.patch]));
    editTasks((tasks) => tasks.map((task) => {
      const patch = patches.get(task.id);
      if (patch?.preserve_recurrence) return { ...task, due_at: patch.due_at, occurrence_at: movedOccurrenceSlot(task, patch.due_at) };
      if (patch) return { ...task, ...patch, ...(patch.all_day && !task.all_day ? { occurrence_at: null } : {}) };
      // The rest is what the server's RPC moves: to today, keeping each task's time and series.
      if (!plan.useRpc || !isOverdue(task, now)) return task;
      if (task.recurrence_rule) return { ...task, due_at: rescheduledOccurrence(task, now) };
      return { ...task, ...rescheduledOverdueFields(task, now) };
    }));
  },
  onSettled: () => settle(keys.tasks),
});

export interface SetTaskTagsVars {
  taskId: string; attach: string[]; detach: string[];
  /** A 집중/체크만 change instead of a tag edit: see `setTaskKind`. */
  kind?: TaskKind;
}

queryClient.setMutationDefaults(writes.setTaskTags, {
  scope,
  mutationFn: async (vars: SetTaskTagsVars) => {
    if (vars.kind) return writeKind({ taskId: vars.taskId, kind: vars.kind });
    validateTagIds([...vars.attach, ...vars.detach]);
    const { api } = accountWrite();
    const detachSet = new Set(vars.detach);
    const attachOnly = vars.attach.filter((tagId) => !detachSet.has(tagId));
    const overlap = vars.attach.filter((tagId) => detachSet.has(tagId));
    await Promise.all([
      ...vars.detach.map((tagId) => api.detachTag(vars.taskId, tagId)),
      ...attachOnly.map((tagId) => api.attachTag(vars.taskId, tagId)),
    ]);
    if (overlap.length) {
      await Promise.all(overlap.map((tagId) => api.attachTag(vars.taskId, tagId)));
    }
  },
  onMutate: async (vars: SetTaskTagsVars) => {
    validateTagIds([...vars.attach, ...vars.detach]);
    await hold(keys.taskTags);
    queryClient.setQueryData<TaskTag[]>(keys.taskTags, (links) => links && applyOptimisticTaskTags(links, vars));
  },
  onSettled: (_data, _error, { kind }: SetTaskTagsVars) => (kind ? settle(keys.tasks, keys.tags, keys.taskTags) : settle(keys.taskTags)),
});

export interface UpdateSectionVars { id: string; patch: SectionPatch }
export interface RenameVars { id: string; name: string }
export type CreateProjectVars = string | { name: string; look?: ListLook };

queryClient.setMutationDefaults(writes.createSection, {
  scope,
  mutationFn: async (input: SectionInput) => {
    try {
      return await api.createSection(input);
    } catch (error) {
      // Already there: an earlier attempt landed but its reply was lost, or another device made it.
      const existing = error instanceof ApiFailure && error.status === 409
        ? (await api.sections()).find((section) => section.project_id === input.project_id && sameName(section.name, input.name))
        : undefined;
      if (!existing) throw error;
      return existing;
    }
  },
  onSuccess: (section: Section) => {
    queryClient.setQueryData<Section[]>(keys.sections, (list) => [...(list ?? []).filter((item) => item.id !== section.id), section]);
  },
  onSettled: () => settle(keys.sections),
});

queryClient.setMutationDefaults(writes.updateSection, {
  scope,
  mutationFn: ({ id, patch }: UpdateSectionVars) => api.updateSection(id, patch),
  onMutate: async ({ id, patch }: UpdateSectionVars) => {
    await hold(keys.sections);
    queryClient.setQueryData<Section[]>(keys.sections, (list) => list?.map((section) => (section.id === id ? { ...section, ...patch } : section)));
  },
  onSettled: () => settle(keys.sections),
});

queryClient.setMutationDefaults(writes.deleteSection, {
  scope,
  mutationFn: (id: string) => api.deleteSection(id),
  onMutate: async (id: string) => {
    await hold(keys.sections, keys.tasks);
    queryClient.setQueryData<Section[]>(keys.sections, (list) => list?.filter((section) => section.id !== id));
    editTasks((tasks) => tasks.map((task) => (task.section_id === id ? { ...task, section_id: null } : task)));
  },
  onSettled: () => settle(keys.sections, keys.tasks),
});

queryClient.setMutationDefaults(writes.createProject, {
  scope,
  // A bare name is what earlier versions left in the queue.
  mutationFn: async (vars: CreateProjectVars) => {
    const { name, look } = typeof vars === 'string' ? { name: vars } : vars;
    const { api, current } = accountWrite();
    let project: Project;
    try {
      project = await api.createProject({ name });
    } catch (error) {
      const existing = error instanceof ApiFailure && error.status === 409
        ? (await api.projects()).find((item) => sameName(item.name, name)) : undefined;
      if (!existing) throw error;
      project = existing;
    }
    // Here, since the screen that chose it is often gone when a list made offline is sent.
    if (look && await projectMetaReady()) {
      current();
      patchProjectMeta(project.id, look);
    }
    return project;
  },
  onSuccess: (project: Project) => {
    queryClient.setQueryData<Project[]>(keys.projects, (list) => [...(list ?? []).filter((item) => item.id !== project.id), project]);
  },
  onSettled: () => settle(keys.projects),
});

queryClient.setMutationDefaults(writes.updateProject, {
  scope,
  mutationFn: ({ id, name }: RenameVars) => api.updateProject(id, { name }),
  onMutate: async ({ id, name }: RenameVars) => {
    await hold(keys.projects);
    queryClient.setQueryData<Project[]>(keys.projects, (list) => list?.map((project) => (project.id === id ? { ...project, name } : project)));
  },
  onSettled: () => settle(keys.projects),
});

queryClient.setMutationDefaults(writes.deleteProject, {
  scope,
  mutationFn: (id: string) => api.deleteProject(id),
  onMutate: async (id: string) => {
    await hold(keys.projects, keys.sections, keys.tasks, keys.completedTasks, keys.done);
    queryClient.setQueryData<Project[]>(keys.projects, (list) => list?.filter((project) => project.id !== id));
    queryClient.setQueryData<Section[]>(keys.sections, (list) => list?.filter((section) => section.project_id !== id));
    const pool = [
      ...(queryClient.getQueryData<Task[]>(keys.tasks) ?? []),
      ...(queryClient.getQueryData<Task[]>(keys.completedTasks) ?? []),
    ];
    const dropped = new Set<string>();
    for (const task of pool) {
      if (task.project_id === id) {
        for (const item of withDescendants(pool, task.id)) dropped.add(item);
      }
    }
    editTasks((tasks) => tasks.filter((task) => !dropped.has(task.id)));
    queryClient.setQueryData<Task[]>(keys.completedTasks, (tasks) => tasks?.filter((task) => !dropped.has(task.id)));
    queryClient.setQueriesData<TaskCompletion[]>(
      { queryKey: keys.done },
      (list) => list?.filter((item) => item.task.project_id !== id && !dropped.has(item.task.id)),
    );
    return [...dropped];
  },
  onSuccess: (_result, _id: string, dropped?: string[]) => forgetTaskApps(dropped ?? []),
  onSettled: () => settle(keys.projects, keys.sections, keys.tasks, keys.taskTags, keys.completedTasks, keys.done),
});

queryClient.setMutationDefaults(writes.createTag, {
  scope,
  mutationFn: async (name: string) => {
    const { api } = accountWrite();
    try {
      validateTag(name);
      return await api.createTag(name);
    } catch (error) {
      const existing = error instanceof ApiFailure && error.status === 409
        ? (await api.tags()).find((tag) => sameName(tag.name, name)) : undefined;
      if (!existing) throw error;
      return existing;
    }
  },
  onSuccess: (tag: Tag) => {
    queryClient.setQueryData<Tag[]>(keys.tags, (list) => [...(list ?? []).filter((item) => item.id !== tag.id), tag]);
  },
  onSettled: () => settle(keys.tags),
});

queryClient.setMutationDefaults(writes.updateTag, {
  scope,
  mutationFn: ({ id, name }: RenameVars) => { validateTag(name); validateTagIds([id]); return api.updateTag(id, name); },
  onMutate: async ({ id, name }: RenameVars) => {
    validateTag(name);
    validateTagIds([id]);
    await hold(keys.tags);
    queryClient.setQueryData<Tag[]>(keys.tags, (list) => list?.map((tag) => (tag.id === id ? { ...tag, name } : tag)));
  },
  onSettled: () => settle(keys.tags),
});

queryClient.setMutationDefaults(writes.deleteTag, {
  scope,
  mutationFn: (id: string) => { validateTagIds([id]); return api.deleteTag(id); },
  onMutate: async (id: string) => {
    validateTagIds([id]);
    await hold(keys.tags, keys.taskTags);
    queryClient.setQueryData<Tag[]>(keys.tags, (list) => list?.filter((tag) => tag.id !== id));
    queryClient.setQueryData<TaskTag[]>(keys.taskTags, (links) => links?.filter((link) => link.tag_id !== id));
  },
  onSettled: () => settle(keys.tags, keys.taskTags),
});

export interface AttachTagByNameVars { taskId: string; name: string }

queryClient.setMutationDefaults(writes.attachTagByName, {
  scope,
  retry: false,
  networkMode: 'always',
  meta: { silentError: true },
  mutationFn: async ({ taskId, name }: AttachTagByNameVars) => {
    validateTag(name);
    const write = accountWrite();
    const tag = await ensureTag(name, write);
    await write.api.attachTag(taskId, tag.id);
    return tag;
  },
  onSuccess: (tag: Tag, { taskId }: AttachTagByNameVars) => {
    queryClient.setQueryData<TaskTag[]>(keys.taskTags, (links) => links && applyOptimisticTaskTags(links, {
      taskId, attach: [tag.id], detach: [],
    }));
  },
  onSettled: () => settle(keys.tags, keys.taskTags),
});

/** Creates the tag if needed and attaches it, serialized inside `dayframe-writes` behind any pending task creation. */
export async function attachTagByName(taskId: string, name: string): Promise<void> {
  const mutation = queryClient.getMutationCache().build<Tag, Error, AttachTagByNameVars, unknown>(queryClient, {
    mutationKey: writes.attachTagByName,
  });
  await mutation.execute({ taskId, name });
}

/** The owner's logical day key (including `dayStartHour`) for a completion instant. */
function doneKeyFor(completedAt?: string) {
  const shift = getPersonalPrefs().dayStartHour;
  let instant: Temporal.Instant;
  try {
    instant = completedAt ? Temporal.Instant.from(completedAt) : Temporal.Now.instant();
  } catch {
    instant = Temporal.Now.instant();
  }
  return keys.doneOn(logicalToday(deviceTimeZone(), shift, instant).toString(), shift);
}

export interface DoneToday {
  completion: TaskCompletion;
  /** False for an earlier occurrence of a repeating task that was completed again since; only the latest can be undone. */
  undoable: boolean;
}

/**
 * What was checked off today, newest first. A task reopened since, and a repeating occurrence whose
 * completion was undone, are left out even though the server keeps their completion records.
 */
export function useDoneToday(): DoneToday[] {
  return useDoneOn();
}

/**
 * What was completed on one logical day (`isoDate`, default today): 할 일's 완료 for the day it shows. A day ahead has
 * nothing and asks for nothing.
 */
export function useDoneOn(isoDate?: string): DoneToday[] {
  const version = useSyncExternalStore(subscribeHidden, getHiddenVersion, getHiddenVersion);
  const dismissed = useDismissedCompletions();
  const zone = deviceTimeZone();
  const { dayStartHour: shift } = usePersonalPrefs();
  const today = logicalToday(zone, shift);
  const date = isoDate ? Temporal.PlainDate.from(isoDate) : today;
  const ahead = Temporal.PlainDate.compare(date, today) > 0;
  const past = Temporal.PlainDate.compare(date, today) < 0;
  const { startMs, endMs } = logicalDayWindow(date, zone, shift, past);
  const { data: open } = useTasks();
  const { data } = useQuery({
    queryKey: keys.doneOn(date.toString(), shift),
    queryFn: () => api.completionsSince(logicalDayStart(date, zone, shift).toString()),
    meta: { persist: false },
    enabled: !ahead,
  });
  const completions = useWithArchivedCompletions(data, startMs, endMs);
  return useMemo(() => {
    void version;
    const current = new Map((open ?? []).map((task) => [task.id, task]));
    const seen = new Set<string>();
    const met = new Set<string>();
    const list: DoneToday[] = [];
    for (const completion of ahead ? [] : completions) {
      const completedMs = Date.parse(completion.completed_at);
      if (completedMs < startMs || completedMs >= endMs) continue;
      if (hiddenIds.has(completion.task.id)) continue;
      if (completion.task.recurrence_rule && repeatedOccurrence(met, completion)) continue;
      if (dismissed.has(completionDismissKey(completion.task.id, completion.completed_at))) continue;
      const now = current.get(completion.task.id);
      const repeats = !!completion.task.recurrence_rule;
      // An open one-off task was reopened; a repeating task back on this occurrence had its completion undone.
      if (repeats ? !now || sameInstant(now.due_at, completion.occurrence_due_at) : !!now) continue;
      if (!repeats && seen.has(completion.task.id)) continue;
      list.push({ completion, undoable: !seen.has(completion.task.id) });
      seen.add(completion.task.id);
    }
    return list;
  }, [completions, open, version, dismissed, ahead, startMs, endMs]);
}

export function useWithArchivedCompletions(current: TaskCompletion[] | undefined, startMs: number, endMs = Infinity) {
  const { data: history } = useQuery<CompletionArchive>({
    queryKey: historyKey, queryFn: skipToken, gcTime: Infinity, meta: { persist: false },
  });
  useEffect(() => {
    if (!history?.loadOlder || !history.rows.length) return;
    if (startMs > Date.parse(history.rows[history.rows.length - 1].completed_at)) return;
    void history.loadOlder().catch(error => {
      if (error?.message !== 'owner') showToast('이전 완료 기록을 불러오지 못했습니다.', { tone: 'error' });
    });
  }, [history, startMs]);
  return useMemo(() => withArchivedDay(current, history?.rows, startMs, endMs), [current, history, startMs, endMs]);
}

/** Open tasks, minus any that are hidden behind a pending "undo delete". */
export function useTasks() {
  const version = useSyncExternalStore(subscribeHidden, getHiddenVersion, getHiddenVersion);
  const query = useQuery({ queryKey: keys.tasks, queryFn: api.openTasks });
  const all = query.data;
  // `version` changes whenever the hidden set does.
  const data = useMemo(() => {
    const visible = version >= 0 ? all?.filter(task => !hiddenIds.has(task.id)) : all;
    return previews.size ? visible?.map(previewTask) : visible;
  }, [all, version]);
  return { ...query, data };
}
export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: api.projects });
export const useSections = () => useQuery({ queryKey: keys.sections, queryFn: api.sections });
export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: api.tags, select: visibleTags<Tag> });
export const useTaskTags = () => useQuery({ queryKey: keys.taskTags, queryFn: readTaskTags });
const completedList = createCompletedList({ all: api.completedTasks, changed: api.tasksChanged, from: api.completedFrom });
const readCompleted = () => completedList.read(claimedAccountId() ?? '', !queryClient.getQueryData(keys.completedTasks));
const completedQuery = { queryKey: keys.completedTasks, queryFn: readCompleted, staleTime: 60_000, meta: { persist: false } };
/**
 * The completed tasks, read first when no screen has yet: they are not saved, so a start begins without them. Waits for a
 * connection. Undefined when they could not be read, or the account changed.
 */
export async function completedTasksOnce(): Promise<Task[] | undefined> {
  const owner = claimedAccountId();
  while (claimedAccountId() === owner) {
    try {
      const list = await queryClient.ensureQueryData<Task[]>(completedQuery);
      return claimedAccountId() === owner ? list : undefined;
    } catch (error) {
      // Any write to a task stops this read (`hold`). It is simply begun again.
      if (!(error instanceof CancelledError)) return undefined;
    }
  }
  return undefined;
}
/** For a kind another device may have changed, which only a whole read shows. */
export const forgetCompleted = completedList.forget;
/** The links of tasks and tags. A kind is one of them and leaves no trace on the task, so a finished task whose kind they contradict has the list read whole. */
export async function readTaskTags(): Promise<TaskTag[]> {
  const links = await api.taskTags();
  // Without the tags no link can be told for a kind. The next read of the links compares again.
  const tags = queryClient.getQueryData<Tag[]>(keys.tags);
  if (tags) {
    const hidden = new Set(tags.filter(tag => isHiddenTag(tag.name)).map(tag => tag.id));
    completedList.matchKinds(new Set(links.filter(link => hidden.has(link.tag_id)).map(link => link.task_id)));
  }
  return links;
}

/** Completed tasks, minus any hidden behind a pending "undo delete". */
export function useCompletedTasks() {
  const version = useSyncExternalStore(subscribeHidden, getHiddenVersion, getHiddenVersion);
  const query = useQuery(completedQuery);
  const all = query.data;
  const data = useMemo(() => (version >= 0 ? all?.filter((task) => !hiddenIds.has(task.id)) : all), [all, version]);
  return { ...query, data };
}

export const byPosition = (a: Task, b: Task) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Sorts scheduled work the way a day is read: by calendar day, timed items chronologically before all-day items, undated last. */
export function bySchedule(a: Task, b: Task): number {
  const aDue = parsedDue(a);
  const bDue = parsedDue(b);
  if (!aDue && !bDue) return a.priority - b.priority || byPosition(a, b);
  if (!aDue) return 1;
  if (!bDue) return -1;
  const dayOrder = aDue.epochDay - bDue.epochDay;
  if (dayOrder !== 0) return dayOrder;
  if (a.all_day !== b.all_day) return a.all_day ? 1 : -1;
  if (!a.all_day && aDue.epochMs !== bDue.epochMs) return aDue.epochMs - bDue.epochMs;
  return a.priority - b.priority || byPosition(a, b);
}

/** Sorts highest priority first (P1 → P4), then earliest due date, then manual order. */
export function byPriority(a: Task, b: Task): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return bySchedule(a, b);
}

/** Sorts alphabetically using Korean-aware collation. */
export function byTitle(a: Task, b: Task): number {
  return a.title.localeCompare(b.title, 'ko') || byPosition(a, b);
}

/** Create, rename, or delete a section inside a project; deleting clears task section links on the server. */
export function useSectionActions() {
  const create = useMutation<Section, Error, SectionInput>({ mutationKey: writes.createSection, scope });
  const rename = useMutation<Section, Error, UpdateSectionVars>({ mutationKey: writes.updateSection, scope });
  const remove = useMutation<void, Error, string>({ mutationKey: writes.deleteSection, scope });
  return {
    create: (projectId: string, name: string, position?: number, onSuccess?: (section: Section) => void) =>
      create.mutate({ project_id: projectId, name, ...(position !== undefined ? { position } : {}) }, { onSuccess }),
    rename: (id: string, name: string) => rename.mutate({ id, patch: { name } }),
    remove: (id: string) => remove.mutate(id),
    creating: create.isPending,
  };
}

/** Create, rename, or delete a project; deleting cascades to its tasks on the server. */
export function useProjectActions() {
  const create = useMutation<Project, Error, CreateProjectVars>({ mutationKey: writes.createProject, scope });
  const rename = useMutation<Project, Error, RenameVars>({ mutationKey: writes.updateProject, scope });
  const remove = useMutation<void, Error, string>({ mutationKey: writes.deleteProject, scope });
  return {
    create: (name: string, onSuccess?: (project: Project) => void, look?: ListLook) => create.mutate({ name, look }, { onSuccess }),
    rename: (id: string, name: string) => rename.mutate({ id, name }),
    remove: (id: string) => remove.mutate(id),
    creating: create.isPending,
  };
}

/** Create, rename, or delete a tag; deleting removes its links from tasks on the server. */
export function useTagActions() {
  const create = useMutation<Tag, Error, string>({ mutationKey: writes.createTag, scope });
  const rename = useMutation<Tag, Error, RenameVars>({ mutationKey: writes.updateTag, scope });
  const remove = useMutation<void, Error, string>({ mutationKey: writes.deleteTag, scope });
  return {
    create: (name: string, onSuccess?: (tag: Tag) => void) => create.mutate(name, { onSuccess }),
    rename: (id: string, name: string) => rename.mutate({ id, name }),
    remove: (id: string) => remove.mutate(id),
  };
}

export interface TaskIndex {
  tasks: Task[];
  byId: Map<string, Task>;
  children: Map<string, Task[]>;
  /** Top-level tasks; subtasks are shown beneath their parent. */
  roots: Task[];
}

export function useTaskIndex(): TaskIndex & { isLoading: boolean; isPending: boolean; isError: boolean; refetch: () => Promise<unknown> } {
  const { data, isLoading, isPending, isError, refetch } = useTasks();
  const index = useMemo<TaskIndex>(() => {
    const tasks = data ?? [];
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const children = new Map<string, Task[]>();
    const roots: Task[] = [];
    for (const task of tasks) {
      // Promote subtasks whose parent is no longer open (e.g. parent completed) so they never vanish silently.
      if (!task.parent_task_id || !byId.has(task.parent_task_id)) {
        roots.push(task);
      } else {
        let list = children.get(task.parent_task_id);
        if (!list) {
          list = [];
          children.set(task.parent_task_id, list);
        }
        list.push(task);
      }
    }
    children.forEach((list) => list.sort(byPosition));
    return { tasks, byId, children, roots };
  }, [data]);
  return { ...index, isLoading, isPending, isError, refetch };
}

/** Direct completed subtasks grouped by parent task ID, plus per-parent open/completed progress counters. */
export function useSubtaskProgress() {
  const { children } = useTaskIndex();
  const { data: completed } = useCompletedTasks();
  return useMemo(() => {
    const completedChildren = new Map<string, Task[]>();
    for (const task of completed ?? []) {
      if (!task.parent_task_id) continue;
      let list = completedChildren.get(task.parent_task_id);
      if (!list) {
        list = [];
        completedChildren.set(task.parent_task_id, list);
      }
      list.push(task);
    }
    completedChildren.forEach((list) => list.sort(byPosition));

    const progress = new Map<string, SubtaskProgress>();
    const parentIds = new Set<string>([...children.keys(), ...completedChildren.keys()]);
    for (const parentId of parentIds) {
      const openCount = children.get(parentId)?.length ?? 0;
      const doneCount = completedChildren.get(parentId)?.length ?? 0;
      const total = openCount + doneCount;
      if (total > 0) progress.set(parentId, { open: openCount, completed: doneCount, total });
    }
    return { completedChildren, progress };
  }, [children, completed]);
}

/** Tag names per task, for list rows. */
export function useTagNames(): Map<string, string[]> {
  const { data: tags } = useTags();
  const { data: links } = useTaskTags();
  return useMemo(() => {
    const names = new Map((tags ?? []).map((tag) => [tag.id, tag.name]));
    const result = new Map<string, string[]>();
    for (const link of links ?? []) {
      const name = names.get(link.tag_id);
      if (!name) continue;
      let list = result.get(link.task_id);
      if (!list) {
        list = [];
        result.set(link.task_id, list);
      }
      list.push(name);
    }
    return result;
  }, [tags, links]);
}

/** The position that places a new task after its siblings. */
export function nextPosition(siblings: Task[]): number {
  return siblings.reduce((max, task) => Math.max(max, task.position), 0) + 1024;
}

/** `doneAt`, or a task still holding its `completed_at`, checks off again what was just reopened: it keeps its own time. */
export const completionVars = (task: Task, doneAt = task.completed_at, requestId = uuid()): CompleteTaskVars => ({
  id: task.id, request_id: requestId, expected_updated_at: task.updated_at, occurrence_due_at: task.due_at,
  completed_at: doneAt ?? new Date().toISOString(),
});

export function useTaskActions() {
  // `mutate` keeps its identity across renders, so the returned actions do too and memoized rows stay put.
  const { mutate: create } = useMutation<Task, Error, CreateTaskVars>({ mutationKey: writes.createTask });
  const { mutate: update } = useMutation<Task, Error, UpdateTaskVars>({ mutationKey: writes.updateTask });
  const { mutate: complete } = useMutation<unknown, Error, CompleteTaskVars>({ mutationKey: writes.completeTask });
  const { mutate: reopen } = useMutation<Task, Error, Task>({ mutationKey: writes.reopenTask });
  const { mutate: remove } = useMutation<void, Error, string>({ mutationKey: writes.deleteTask });
  const { mutate: reorder } = useMutation<void, Error, ReorderVars>({ mutationKey: writes.reorderTasks });
  const { mutate: rescheduleOverdue } = useMutation<unknown, Error, { at: number }>({ mutationKey: writes.rescheduleOverdue });
  const { mutate: setTags } = useMutation<void, Error, SetTaskTagsVars>({ mutationKey: writes.setTaskTags });
  return useMemo(() => ({
    create: (vars: Omit<CreateTaskVars, 'id'>) => {
      const id = uuid();
      const { input } = vars;
      const taskKind = initialKind(vars, listChecks(input.project_id));
      const names = (vars.tagNames ?? []).filter(name => !isHiddenTag(name));
      if (names.length !== vars.tagNames?.length && vars.tagNames?.length) showToast(kindCopy.reserved, { why: 'blocked' });
      create({ ...vars, id, taskKind, tagNames: taskKind === 'check' ? [CHECK_ONLY_TAG, ...names] : names,
        ...(vars.batchLine ? { batchLine: { ...vars.batchLine, taskKind } } : {}),
      });
      return id;
    },
    update: (id: string, patch: TaskPatch, notesFrom?: string) => update({ id, patch, ...(notesFrom === undefined ? {} : { notesFrom }) }),
    complete: (task: Task, doneAt?: string | null, requestId?: string) => complete(completionVars(task, doneAt, requestId)),
    reopen: (task: Task) => reopen(task),
    remove: (id: string) => remove(id),
    reorder: (vars: ReorderVars) => reorder(vars),
    rescheduleOverdue: () => rescheduleOverdue({ at: Date.now() }),
    setTags: (vars: SetTaskTagsVars) => setTags(vars),
  }), [create, update, complete, reopen, remove, reorder, rescheduleOverdue, setTags]);
}
