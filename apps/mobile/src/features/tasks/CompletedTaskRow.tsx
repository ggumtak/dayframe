import { memo, type ReactNode, useCallback, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Checkbox } from '@/components/Checkbox';
import { Icon, SelectBox, Txt, useRowBackground } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, unhideTasks, useTaskActions } from '@/data/tasks';
import { withDescendants } from '@/data/taskTree';
import { deferDelete } from '@/features/tasks/pendingDeletes';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { type CompletedEntry, completedDeleteMessage, completedDeletePlan } from './completedEntries';
import { dismissCompletions, restoreDismissedCompletions } from './dismissedCompletions';
import { SwipeDeleteRow } from './SwipeDeleteRow';

export type { CompletedEntry } from './completedEntries';
export { completedEntryKey } from './completedEntries';

/**
 * One finished task on a "완료한 일" list (오늘의 완료, 완료 기록, 목록의 완료, 검색의 완료): the gesture matrix row.
 * - tap: `onPress` (open `CompletedInspectSheet`); in selection mode, toggles the row
 * - long press: `onStartSelect` (multi-select), never a delete
 * - left-to-right: 다시 열기 at once (`onReopen`, not for a repeat's occurrence); right-to-left: [삭제], acting on a tap
 * - the round check (a one-off) reopens; a repeat's occurrence shows a quiet repeat mark instead, unless the host can
 *   take that occurrence back (`reopensOccurrence`: 오늘's 완료, where a repeat checked off today can be unchecked)
 */
export const CompletedTaskRow = memo(function CompletedTaskRow({
  entry, meta, trailing, nested, last, undoable = true, reopensOccurrence, selecting, selected, focused,
  onPress, onToggleSelect, onStartSelect, onReopen, onDelete,
}: {
  entry: CompletedEntry;
  /** The faint second line (time · list or parent). */
  meta?: string;
  /** Drawn at the right end of the row (a subtask count). */
  trailing?: ReactNode;
  /** A finished subtask under its finished parent: smaller and indented. */
  nested?: boolean;
  /** The card's last row: no hairline under it. */
  last?: boolean;
  /** False when the completion can no longer be taken back (an older repeat occurrence): the check is dimmed. */
  undoable?: boolean;
  /** `onReopen` can also take back a repeat's occurrence (it moves the task back to that occurrence). */
  reopensOccurrence?: boolean;
  selecting?: boolean;
  selected?: boolean;
  focused?: boolean;
  onPress: (entry: CompletedEntry) => void;
  onToggleSelect: (entry: CompletedEntry) => void;
  onStartSelect?: (entry: CompletedEntry) => void;
  onReopen?: (entry: CompletedEntry) => void;
  onDelete: (entry: CompletedEntry) => void;
}) {
  const { colors } = useTheme();
  const resting = useRowBackground();
  const { task, isRecurring } = entry;
  const canReopen = !!onReopen && (!isRecurring || !!reopensOccurrence) && undoable;
  // The long press re-renders the row as selectable without `onLongPress`; this keeps its release from toggling it off.
  const longPressed = useRef(false);

  return (
    <SwipeDeleteRow
      enabled={!selecting} label={task.title + ' 삭제'} onDelete={() => onDelete(entry)}
      onSwipeRight={canReopen ? () => onReopen(entry) : undefined}>
      <View
        style={[
          styles.row, nested && styles.nested,
          { backgroundColor: selected || focused ? colors.accentSoft : resting },
        ]}>
        <View style={styles.lead}>
          {selecting ? (
            <SelectBox selected={!!selected} size={nested ? 18 : 22} label={task.title + ' 선택'} onPress={() => onToggleSelect(entry)} />
          ) : isRecurring && !reopensOccurrence ? (
            <View
              accessibilityLabel={task.title + ' 반복 완료 기록'}
              style={[styles.recurringMark, { borderColor: colors.border, backgroundColor: colors.surfaceMuted }]}>
              <Icon name="repeat" size={12} color={colors.textMuted} />
            </View>
          ) : (
            <View style={{ opacity: undoable ? 1 : 0.5 }}>
              <Checkbox
                checked done size={nested ? 18 : 20} priority={task.priority} label={task.title + ' 완료 취소'}
                onPress={() => {
                  if (canReopen) onReopen(entry);
                }} />
            </View>
          )}
        </View>
        <Pressable
          accessibilityRole={selecting ? 'checkbox' : 'button'}
          accessibilityState={selecting ? { checked: !!selected } : undefined}
          accessibilityLabel={selecting ? task.title + ' 선택' : task.title + ' 완료 상세 보기'}
          onPressIn={() => {
            longPressed.current = false;
          }}
          onPress={() => {
            if (longPressed.current) {
              longPressed.current = false;
              return;
            }
            if (selecting) {
              haptic.tap();
              onToggleSelect(entry);
              return;
            }
            haptic.tap();
            onPress(entry);
          }}
          onLongPress={!selecting && onStartSelect ? () => {
            longPressed.current = true;
            haptic.medium();
            onStartSelect(entry);
          } : undefined}
          delayLongPress={350}
          style={({ pressed }) => [
            styles.body, nested && styles.nestedBody, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 },
            last && styles.lastBody,
          ]}>
          <View style={styles.text}>
            <Txt
              variant={nested ? 'small' : 'taskTitle'} numberOfLines={2}
              style={{ color: colors.textFaint, textDecorationLine: 'line-through' }}>
              {task.title}
            </Txt>
            {meta ? <Txt variant="meta" tone="faint" tabular numberOfLines={1}>{meta}</Txt> : null}
          </View>
          {trailing}
        </Pressable>
      </View>
    </SwipeDeleteRow>
  );
});

/**
 * Reopen and delete for finished tasks, with their undo: what CompletedTaskRow and CompletedInspectSheet call.
 * Delete hides one-off tasks (and what is under them) at once and deletes them when the toast goes; a repeat's
 * occurrence is only dismissed from the record. Reopen puts a one-off task back on the list.
 */
export function useCompletedEntryActions() {
  const actions = useTaskActions();

  /** `alsoHide`: more rows to hide with them (finished subtasks listed under a finished parent), restored on undo. */
  const remove = useCallback((entries: readonly CompletedEntry[], alsoHide: readonly string[] = []) => {
    if (!entries.length) return;
    haptic.warning();
    const pool = [
      ...(queryClient.getQueryData<Task[]>(keys.tasks) ?? []),
      ...(queryClient.getQueryData<Task[]>(keys.completedTasks) ?? []),
    ];
    const planned = completedDeletePlan(entries, (id) => withDescendants(pool, id));
    const plan = { ...planned, hiddenIds: [...new Set([...planned.hiddenIds, ...alsoHide])] };
    if (plan.hiddenIds.length) hideTasks(plan.hiddenIds);
    if (plan.dismissKeys.length) dismissCompletions(plan.dismissKeys);
    const pending = deferDelete(plan.rootIds, actions.remove);
    showToast(completedDeleteMessage(entries.length), {
      actionLabel: '실행 취소',
      onAction: () => {
        pending.undo();
        if (plan.hiddenIds.length) unhideTasks(plan.hiddenIds);
        if (plan.dismissKeys.length) restoreDismissedCompletions(plan.dismissKeys);
      },
      onDismiss: pending.commit,
    });
  }, [actions]);

  const reopen = useCallback((entry: CompletedEntry) => {
    if (entry.isRecurring) return;
    const { task } = entry;
    haptic.tap();
    actions.reopen(task);
    showToast(`‘${task.title}’${josa(task.title, '을/를')} 할 일로 되돌렸습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        const current = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === task.id);
        if (current) actions.complete(current, entry.completedAt);
      },
    });
  }, [actions]);

  const reopenMany = useCallback((entries: readonly CompletedEntry[]) => {
    const targets = entries.filter((entry) => !entry.isRecurring);
    if (!targets.length) return;
    if (targets.length === 1) {
      reopen(targets[0]);
      return;
    }
    haptic.tap();
    const seen = new Set<string>();
    const unique: Task[] = [];
    for (const entry of targets) {
      if (seen.has(entry.task.id)) continue;
      seen.add(entry.task.id);
      unique.push(entry.task);
      actions.reopen(entry.task);
    }
    showToast(`완료한 할 일 ${unique.length}개를 다시 열었습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const task of unique) {
          const current = openTasks.find((item) => item.id === task.id);
          if (current) actions.complete(current, task.completed_at);
        }
      },
    });
  }, [actions, reopen]);

  return { remove, reopen, reopenMany };
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.lg },
  nested: { paddingLeft: space.lg + 28 },
  // A 22dp slot: the square check and the round select mark swap without moving the title.
  lead: { paddingTop: 12, paddingRight: space.md, width: 22 + space.md, alignItems: 'center' },
  recurringMark: { width: 20, height: 20, borderRadius: 5, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  body: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 46, paddingVertical: 11, paddingRight: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  nestedBody: { minHeight: 38, paddingVertical: 8 },
  lastBody: { borderBottomWidth: 0 },
  text: { flex: 1, gap: 2 },
});
