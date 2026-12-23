import { useCallback, useMemo, useRef, useState } from 'react';

import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { isTaskHidden } from '@/data/tasks';
import { taskApps } from '@/features/appLink/taskApps';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { viewSteps } from '@/features/habitSteps/state';
import { loadReminderOverrides } from '@/features/reminders/overrides';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessSteps } from '@/features/sync/storage';
import { getDailyFocus } from '@/features/tasks/mitStore';
import { taskLinks } from '@/features/tasks/taskLinks';
import { liveKinds } from '@/features/tasks/useTaskKinds';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import type { Habit, HabitLog, Project, Tag, Task, TaskTag } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { appendChatToRoom, getRoomById } from './askChat';
import { type AppliedItem, type AppliedPlace, appliedPlaces, laterUndo, type LaterUndo, runLaterUndo, type UndoWorld } from './laterUndo';
import { laterUndoCopy } from './laterUndoCopy';
import { undoFailed } from './writingCopy';

/** What is on this phone now, as the cache and the stores hold it. Null once another account is signed in. */
async function readWorld(owner: string): Promise<UndoWorld | null> {
  // A change reaches the cache a moment after it is made.
  await new Promise((done) => setTimeout(done, 0));
  const [reminders, steps] = await Promise.all([loadReminderOverrides(), accessSteps(owner)]);
  if (claimedAccountId() !== owner) return null;
  const today = logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();
  const { mitIds, eveningIds } = getDailyFocus(today);
  const rows = <T>(key: readonly unknown[]) => queryClient.getQueryData<T[]>(key) ?? [];
  return {
    tasks: rows<Task>(keys.tasks).filter((task) => !task.completed_at && !isTaskHidden(task.id)),
    projects: rows<Project>(keys.projects), tags: rows<Tag>(keys.tags), taskTags: rows<TaskTag>(keys.taskTags),
    kinds: liveKinds(true).kinds,
    taskExtras: (id) => [mitIds.includes(id), eveningIds.includes(id), reminders.tasks[id] ?? null, taskApps.get()[id] ?? null, taskLinks.get()[id] ?? null],
    habits: rows<Habit>(keys.habits),
    habitLogs: (id) => queryClient.getQueryData<HabitLog[]>(keys.habitLogs(id)),
    habitExtras: (id) => [getHabitMetaMap()[id] ?? null, reminders.habits[id] ?? null],
    habitSteps: (id) => viewSteps(steps, id, today).map((step) => step.title),
  };
}

export interface AppliedChange { roomId: string; messageId: string; places: AppliedPlace[]; undo: LaterUndo | null }

/** The newest change made in this chat. In memory only: it is gone with the screen, never offered on another day. */
export function useLaterUndo(owner: string | undefined) {
  const [change, setChange] = useState<AppliedChange | null>(null);
  const running = useRef(false);

  /** Remembers what the last message of the room did; true when its undo is shown there and no toast has to offer it. */
  const keep = useCallback(async (roomId: string, items: readonly AppliedItem[], undoable: boolean) => {
    const messageId = getRoomById(roomId)?.messages.at(-1)?.id;
    const world = owner && messageId ? await readWorld(owner).catch(() => null) : null;
    if (!world || !messageId) {
      setChange(null);
      return false;
    }
    const undo = undoable ? laterUndo(world, items) : null;
    setChange({ roomId, messageId, undo, places: appliedPlaces(world, items) });
    return !!undo;
  }, [owner]);

  const run = useCallback(async () => {
    if (!owner || !change?.undo || running.current) return;
    running.current = true;
    try {
      const world = await readWorld(owner);
      if (!world) return;
      const { undone, left, failed } = await runLaterUndo(world, change.undo);
      setChange(null);
      const lines = (items: AppliedItem[]) => items.map((item) => item.line).join('\n');
      appendChatToRoom(change.roomId, {
        role: 'assistant',
        text: [
          undone.length ? laterUndoCopy.undone + '\n' + lines(undone) : '',
          left.length ? (undone.length ? laterUndoCopy.left : laterUndoCopy.allLeft) + '\n' + lines(left) : '',
        ].filter(Boolean).join('\n\n'),
        ...(undone.length ? { status: 'undone' as const } : {}),
      });
      if (failed) showToast(undoFailed, { tone: 'error' });
    } catch {
      showToast(undoFailed, { tone: 'error' });
    } finally {
      running.current = false;
    }
  }, [owner, change]);

  return useMemo(() => ({ change, keep, run }), [change, keep, run]);
}
