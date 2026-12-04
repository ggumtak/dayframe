import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';

import { Divider, Row, Sheet, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, unhideTasks, useTagNames, useTaskActions, useTaskIndex, withDescendants } from '@/data/tasks';
import { deferDelete } from './pendingDeletes';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import { promotedSubtaskInput, rootSiblingsIn } from './subtaskPromotion';
import { useTaskFlow } from './useTaskFlow';

/**
 * 상위 할 일로 분리: a top-level copy of the subtask in its parent's list, with anything nested under it; the original
 * goes when the undo toast does. Pass the subtask as it should be copied (the task screen passes its unsaved edits).
 */
export function usePromoteSubtask() {
  const actions = useTaskActions();
  const tagNames = useTagNames();
  const { byId } = useTaskIndex();
  return useCallback((task: Task) => {
    haptic.success();
    const open = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const completed = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    const completedParent = completed.find((item) => item.id === task.parent_task_id);
    const owner = (task.parent_task_id ? byId.get(task.parent_task_id) : undefined) ?? completedParent;
    const input = promotedSubtaskInput(task, owner, rootSiblingsIn(open, owner?.project_id ?? null));
    const copyId = actions.create({ input, tagNames: tagNames.get(task.id) });
    // The server never changes a task's parent, so the original goes once the toast does (hidden until then) and
    // anything nested under it moves along under the copy.
    const nested = open.filter((item) => item.parent_task_id === task.id);
    for (const child of nested) {
      actions.create({
        input: {
          title: child.title,
          notes: child.notes,
          priority: child.priority,
          timezone: child.timezone,
          position: child.position,
          parent_task_id: copyId,
          ...(child.due_at ? { due_at: child.due_at, all_day: child.all_day } : {}),
          ...(child.recurrence_rule ? { recurrence_rule: child.recurrence_rule, recurrence_mode: child.recurrence_mode } : {}),
          ...(child.recurrence_local_time ? { recurrence_local_time: child.recurrence_local_time } : {}),
          ...(child.duration_minutes ? { duration_minutes: child.duration_minutes } : {}),
        },
        tagNames: tagNames.get(child.id),
      });
    }
    const completedNested = completed.filter((item) => item.parent_task_id === task.id);
    const hidden = [...withDescendants(open, task.id)];
    hideTasks(hidden);
    // The copy exists already; the original is deleted when the toast closes, or on the next start if the app is
    // closed first (never left as a duplicate).
    const pending = deferDelete([task.id], actions.remove);
    const baseMessage = `‘${task.title}’${josa(task.title, '을/를')} 상위 할 일로 분리했습니다.`;
    const message = completedNested.length > 0
      ? `${baseMessage} (완료된 하위 작업 ${completedNested.length}개 제외)`
      : baseMessage;
    showToast(message, {
      actionLabel: '실행 취소',
      // Deleting the copy takes its nested copies with it (the server cascades).
      onAction: () => {
        pending.undo();
        unhideTasks(hidden);
        actions.remove(copyId);
      },
      onDismiss: pending.commit,
    });
  }, [actions, tagNames, byId]);
}

/**
 * The one menu a subtask gets (UX law 3): 이름 수정 · 상위 할 일로 분리 · 세부 설정 열기, then 삭제 (undo in its toast).
 * Never the parent's TaskMenu, and nothing here deletes without an undo.
 */
export function SubtaskMenu({ task, onClose }: { task: Task | null; onClose: () => void }) {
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
  return <SubtaskMenuContent key={`${lastTask.id}-${openId}`} visible={!!task} task={lastTask} onClose={onClose} />;
}

function SubtaskMenuContent({ visible, task: opened, onClose }: { visible: boolean; task: Task; onClose: () => void }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const promoteSubtask = usePromoteSubtask();
  const { byId } = useTaskIndex();
  const task = byId.get(opened.id) ?? opened;
  const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(task.title);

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
      if (matchesCombo(event, 'r')) {
        setRenaming(true);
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
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.head}>
        <Txt variant="heading" numberOfLines={2}>{task.title}</Txt>
        {parent ? <Txt variant="small" tone="muted" numberOfLines={1}>{'↑ ' + parent.title}</Txt> : null}
      </View>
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
        <Row icon="edit-3" label="이름 수정" onPress={() => setRenaming(true)} />
      )}
      <Row icon="corner-left-up" label="상위 할 일로 분리" onPress={promote} />
      <Row icon="sliders" label="세부 설정 열기" onPress={openDetail} />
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
