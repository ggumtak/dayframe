import { copyTaskApps } from '@/features/appLink/taskApps';
import { copySources, kindReader } from '@/features/tasks/useTaskKinds';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';

import { Divider, Row, Sheet, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, unhideTasks, useTagNames, useTaskActions, useTaskIndex } from '@/data/tasks';
import { withDescendants, withOpenDescendants } from '@/data/taskTree';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { setTaskReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import { deferDelete } from './pendingDeletes';
import { promotedSubtaskInput, rootSiblingsIn } from './subtaskPromotion';
import type { TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';
import { useTaskFlow } from './useTaskFlow';

/**
 * 상위 할 일로 분리: a top-level copy of the subtask in its parent's list, preserving every open descendant
 * (including grandchildren), reminders, and task links; the original goes when the undo toast does.
 * Pass the subtask as it should be copied (the task screen passes its unsaved edits).
 */
export function usePromoteSubtask() {
  const actions = useTaskActions();
  const tagNames = useTagNames();
  const { byId } = useTaskIndex();
  const reminderOverrides = useReminderOverrides();
  return useCallback((task: Task) => {
    const kindOf = kindReader([task], 'open');
    if (!kindOf) return false;
    haptic.success();
    const open = copySources() ?? [];
    const completed = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    const completedParent = completed.find((item) => item.id === task.parent_task_id);
    const owner = (task.parent_task_id ? byId.get(task.parent_task_id) : undefined) ?? completedParent;
    const input = promotedSubtaskInput(task, owner, rootSiblingsIn(open, owner?.project_id ?? null));
    const copyId = actions.create({ input, taskKind: kindOf(task.id), tagNames: tagNames.get(task.id), copyOf: task.id });

    // The server never changes a task's parent, so the original goes once the toast does (hidden until then) and
    // the entire open descendant tree (children, grandchildren, ...) is cloned under the copy.
    const idMap = new Map<string, string>([[task.id, copyId]]);
    const cloneDescendants = (oldParentId: string, newParentId: string) => {
      const directChildren = open
        .filter((item) => item.parent_task_id === oldParentId)
        .sort((a, b) => a.position - b.position);
      for (const child of directChildren) {
        const clonedChildId = actions.create({
          input: {
            title: child.title,
            notes: child.notes,
            priority: child.priority,
            timezone: child.timezone,
            position: child.position,
            parent_task_id: newParentId,
            ...(child.due_at ? { due_at: child.due_at, all_day: child.all_day } : {}),
            ...(child.recurrence_rule ? { recurrence_rule: child.recurrence_rule, recurrence_mode: child.recurrence_mode } : {}),
            ...(child.recurrence_local_time ? { recurrence_local_time: child.recurrence_local_time } : {}),
            ...(child.duration_minutes ? { duration_minutes: child.duration_minutes } : {}),
          },
          taskKind: kindOf(child.id), tagNames: tagNames.get(child.id), copyOf: task.id,
        });
        idMap.set(child.id, clonedChildId);
        cloneDescendants(child.id, clonedChildId);
      }
    };
    cloneDescendants(task.id, copyId);
    copyTaskApps(idMap);

    // Carry over per-task reminder overrides onto each cloned task.
    const copiedReminders: string[] = [];
    for (const [oldId, newId] of idMap.entries()) {
      const ownReminder = reminderOverrides.tasks[oldId];
      if (ownReminder !== undefined) {
        setTaskReminder(newId, ownReminder);
        copiedReminders.push(newId);
      }
    }

    // Carry over start-after taskLinks (both outgoing on promoted nodes and incoming links pointing to them).
    const prevLinksSnapshot = taskLinks.get();
    const migratedIncomingOwners: { ownerId: string; prev: TaskLink }[] = [];
    const migratedOutgoingNewIds: string[] = [];
    taskLinks.set((previous) => {
      let changed = false;
      const next: Record<string, TaskLink> = { ...previous };
      for (const [oldId, newId] of idMap.entries()) {
        const outgoing = previous[oldId];
        if (outgoing) {
          const mappedTarget = outgoing.kind === 'task' && idMap.has(outgoing.id)
            ? { kind: 'task' as const, id: idMap.get(outgoing.id)! }
            : outgoing;
          next[newId] = mappedTarget;
          migratedOutgoingNewIds.push(newId);
          changed = true;
        }
      }
      for (const [ownerId, link] of Object.entries(previous)) {
        if (idMap.has(ownerId)) continue;
        if (link.kind === 'task' && idMap.has(link.id)) {
          migratedIncomingOwners.push({ ownerId, prev: link });
          next[ownerId] = { kind: 'task', id: idMap.get(link.id)! };
          changed = true;
        }
      }
      return changed ? next : previous;
    });

    const allDescendantIds = withDescendants([...open, ...completed], task.id);
    const completedNestedCount = completed.filter((item) => item.id !== task.id && allDescendantIds.has(item.id)).length;
    const hidden = [...withOpenDescendants(open, completed, task.id)];
    hideTasks(hidden);
    // The copy exists already; the original is deleted when the toast closes, or on the next start if the app is
    // closed first (never left as a duplicate).
    const pending = deferDelete([task.id], actions.remove);
    const baseMessage = `‘${task.title}’${josa(task.title, '을/를')} 상위 할 일로 분리했습니다.`;
    const message = completedNestedCount > 0
      ? `${baseMessage} (완료된 하위 작업 ${completedNestedCount}개 제외)`
      : baseMessage;
    showToast(message, {
      actionLabel: '실행 취소',
      // Deleting the copy takes its nested copies with it (the server cascades).
      onAction: () => {
        pending.undo();
        unhideTasks(hidden);
        actions.remove(copyId);
        for (const newId of copiedReminders) setTaskReminder(newId, null);
        if (migratedOutgoingNewIds.length > 0 || migratedIncomingOwners.length > 0) {
          taskLinks.set((current) => {
            const restored = { ...current };
            for (const newId of migratedOutgoingNewIds) delete restored[newId];
            for (const { ownerId, prev } of migratedIncomingOwners) restored[ownerId] = prev;
            for (const oldId of idMap.keys()) {
              if (prevLinksSnapshot[oldId]) restored[oldId] = prevLinksSnapshot[oldId];
            }
            return restored;
          });
        }
      },
      onDismiss: () => {
        pending.commit();
        for (const oldId of hidden) setTaskReminder(oldId, null);
        taskLinks.set((current) => {
          let changed = false;
          const cleaned = { ...current };
          for (const oldId of hidden) {
            if (oldId in cleaned) {
              delete cleaned[oldId];
              changed = true;
            }
          }
          return changed ? cleaned : current;
        });
      },
    });
    return true;
  }, [actions, tagNames, byId, reminderOverrides.tasks]);
}

/**
 * The one menu a subtask gets (UX law 3): 이름 수정 · 상위 할 일로 분리 · 세부 설정 열기, then 삭제 (undo in its toast).
 * Never the parent's TaskMenu, and nothing here deletes without an undo.
 */
type SubtaskMenuProps = { task: Task | null; onClose: () => void; onRename?: (task: Task) => void };

export function SubtaskMenu({ task, onClose, onRename }: SubtaskMenuProps) {
  const [lastTask, setLastTask] = useState<Task | null>(task);
  const [openId, setOpenId] = useState(0);
  const [wasOpen, setWasOpen] = useState(!!task);
  if (task && !wasOpen) {
    setWasOpen(true);
    setOpenId((n) => n + 1);
    setLastTask(task);
  } else if (!task && wasOpen) {
    setWasOpen(false);
  } else if (task && lastTask?.id !== task.id) {
    setOpenId((n) => n + 1);
    setLastTask(task);
  }
  if (!lastTask) return null;
  return <SubtaskMenuContent key={`${lastTask.id}-${openId}`} visible={!!task} task={lastTask} onClose={onClose} onRename={onRename} />;
}

function SubtaskMenuContent({ visible, task: opened, onClose, onRename }: SubtaskMenuProps & { visible: boolean; task: Task }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const promoteSubtask = usePromoteSubtask();
  const { byId } = useTaskIndex();
  const task = byId.get(opened.id) ?? opened;
  const isCompleted = !!task.completed_at;
  const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const pendingRename = useRef(false);

  const rename = () => {
    if (!onRename) return setRenaming(true);
    // An input mounted under the closing modal loses focus (and commits on blur).
    pendingRename.current = true;
    onClose();
  };

  const saveName = () => {
    const title = draft.trim();
    if (!title || title === task.title) {
      setRenaming(false);
      return;
    }
    const previous = task.title;
    haptic.tap();
    actions.update(task.id, { title });
    onClose();
    showToast('이름을 바꿨습니다.', { actionLabel: '실행 취소', onAction: () => actions.update(task.id, { title: previous }) });
  };

  const promote = () => {
    onClose();
    promoteSubtask(task);
  };

  const reopen = () => {
    onClose();
    haptic.tap();
    flow.reopen(task);
  };

  const openDetail = () => {
    onClose();
    router.push({ pathname: '/task/[id]', params: { id: task.id } });
  };

  const remove = () => {
    onClose();
    haptic.warning();
    flow.remove(task);
  };

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (renaming) setRenaming(false);
        else onClose();
        return true;
      }
      if (event.editing) return false;
      if (!isCompleted && matchesCombo(event, 'r')) {
        rename();
        return true;
      }
      if (matchesCombo(event, 'enter') || matchesCombo(event, 'o')) {
        openDetail();
        return true;
      }
      if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        remove();
        return true;
      }
      return true;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible },
  );

  return (
    <Sheet visible={visible} onClose={onClose} onExited={() => {
      if (!pendingRename.current) return;
      pendingRename.current = false;
      onRename?.(task);
    }}>
      <View style={styles.head}>
        <Txt variant="heading" numberOfLines={2}>{task.title}</Txt>
        {parent ? <Txt variant="small" tone="muted" numberOfLines={1}>{'↑ ' + parent.title}</Txt> : null}
      </View>
      {isCompleted ? (
        <>
          <Row icon="rotate-ccw" label="다시 열기" onPress={reopen} />
          <Row icon="sliders" label="세부 설정 열기" onPress={openDetail} />
        </>
      ) : (
        <>
          {renaming ? (
            <View style={styles.renameRow}>
              <TextInput
                value={draft} onChangeText={setDraft} autoFocus selectTextOnFocus maxLength={500}
                returnKeyType="done" submitBehavior="submit" onSubmitEditing={saveName}
                accessibilityLabel="하위 작업 이름" placeholder="이름" placeholderTextColor={colors.textFaint}
                style={[
                  type.body, styles.input,
                  { color: colors.text, backgroundColor: colors.surfaceMuted, borderColor: colors.border },
                  Platform.select({ web: { outlineStyle: 'none' } as object, default: {} }),
                ]} />
              <Row icon="check" label="저장" onPress={saveName} />
            </View>
          ) : (
            <Row icon="edit-3" label="이름 수정" onPress={rename} />
          )}
          <Row icon="corner-left-up" label="상위 할 일로 분리" onPress={promote} />
          <Row icon="sliders" label="세부 설정 열기" onPress={openDetail} />
        </>
      )}
      <Divider style={{ marginVertical: space.xs }} />
      <Row icon="trash-2" label="삭제" tone="danger" onPress={remove} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { gap: 2, marginBottom: space.md },
  renameRow: { gap: space.xs },
  input: { fontFamily, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, paddingVertical: 10 },
});
