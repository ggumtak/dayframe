import { useMutationState } from '@tanstack/react-query';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { Button, SelectBox, Sheet, Txt } from '@/components/ui';
import { isTaskHidden, useCompletedTasks, useTaskActions } from '@/data/tasks';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDue } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { toggleSelected } from './batchUndo';
import { overduePlan, type OverdueRow, type Selection } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deleteOverdue, heldPress, SECOND_TAP_MS } from './taskRemoval';

const rowId = (row: OverdueRow) => row.task.id;

export function useOverduePlan(overdue: readonly Task[], open: readonly Task[], selection?: Selection, checks?: ReadonlySet<string>) {
  const { data: completed } = useCompletedTasks();
  const pending = useMutationState({
    filters: { mutationKey: ['write'], status: 'pending' },
    select: m => ({ mutationKey: m.options.mutationKey, status: m.state.status, variables: m.state.variables }),
  });
  return useMemo(() => overduePlan(overdue, { open, completed, pending, hidden: isTaskHidden }, selection, checks),
    [overdue, open, completed, pending, selection, checks]);
}

export function useOverdueDelete(actions: ReturnType<typeof useTaskActions>, overdue: readonly Task[], open: readonly Task[],
  checks?: ReadonlySet<string>) {
  const plan = useOverduePlan(overdue, open, undefined, checks);
  const [picking, setPicking] = useState<Set<string> | null>(null);
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), SECOND_TAP_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  const closing = useRef(false);
  const close = () => { closing.current = true; setPicking(null); };
  return {
    tasks: plan.tasks, count: plan.rows.length, picking: !!picking,
    pick: () => {
      closing.current = false;
      setPicking(new Set(plan.rows.flatMap(row => row.effect === 'keep' ? [row.task.id] : [...row.family])));
    },
    deleteAll: () => { setSettling(true); deleteOverdue(actions, plan, true); },
    layer: (
      <>
        {/* A second tap must not land on the row that replaces the button. */}
        {settling ? <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} /> : null}
        <Sheet visible={!!picking} onClose={close} title={copy.title}>
          {picking ? <DeleteOverdueList overdue={overdue.filter(t => picking.has(t.id))} open={open} closing={closing} onClose={close} /> : null}
        </Sheet>
      </>
    ),
  };
}

/** Only rows overdue when the sheet opened can be selected. Keep the ticks under a collapsed parent. */
export function DeleteOverdueList({ overdue, open, closing, onClose }: {
  overdue: readonly Task[];
  open: readonly Task[];
  closing: RefObject<boolean>;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const actions = useTaskActions();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [selection, select] = useState<Selection>(() => {
    const listed = new Set(overdue.map(t => t.id));
    return { listed, ticked: listed };
  });
  const plan = useOverduePlan(overdue, open, selection);
  const { rows, checked } = plan;
  // A missing or disabled row needs an explicit tick if it becomes available later.
  if (checked.size < selection.ticked.size) select({ ...selection, ticked: checked });
  const choices = rows.filter(row => row.effect !== 'keep').map(rowId);
  const count = plan.chosen.length;
  const all = choices.length === count;
  const cursor = useListCursor(rows, rowId, { scrollRef, estimatedRowHeight: 60 });

  const toggle = (row: OverdueRow) => {
    if (row.effect === 'keep') return;
    haptic.tap();
    select({ ...selection, ticked: toggleSelected(checked, row.task.id) });
  };
  const toggleAll = () => {
    haptic.tap();
    select({ ...selection, ticked: all ? new Set() : new Set([...checked, ...choices]) });
  };
  const [held] = useState(heldPress);
  const confirm = () => {
    if (!count || closing.current) return;
    deleteOverdue(actions, plan);
    onClose();
  };

  useKeyHandler(event => {
    if (closing.current || event.editing || matchesCombo(event, 'escape')) return false;
    if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) cursor.move(1);
    else if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) cursor.move(-1);
    else if (event.repeat) return true;
    else if (matchesCombo(event, 'mod+enter')) confirm();
    else if (matchesCombo(event, 'mod+a')) toggleAll();
    else if (cursor.focusedItem && (matchesCombo(event, 'x') || matchesCombo(event, 'space'))) toggle(cursor.focusedItem);
    return true;
  }, { priority: KEY_PRIORITY.sheet });

  if (!rows.length) return <Txt tone="muted" style={styles.none}>{copy.none}</Txt>;
  return (
    <>
      <View style={styles.head}>
        <Txt variant="small" tone="muted" style={styles.hint}>{copy.hint}</Txt>
        {choices.length ? (
          <Pressable accessibilityRole="button" onPress={toggleAll} hitSlop={{ left: 8, right: 8 }}
            style={({ pressed }) => [styles.all, { opacity: pressed ? 0.6 : 1 }]}>
            <Txt variant="smallStrong">{all ? copy.selectNone : copy.selectAll}</Txt>
          </Pressable>
        ) : null}
      </View>
      <ScrollView ref={scrollRef} style={styles.list}>
        {rows.map((row, index) => {
          const { task } = row;
          const on = checked.has(task.id), kept = row.effect === 'keep';
          const note = kept ? copy.keptRow : row.effect === 'skip' ? copy.repeats
            : row.family.size > 1 ? copy.subtasks(row.family.size - 1) : null;
          const due = formatDue(task, timeFormat, dayStartHour);
          return (
            <Pressable
              key={task.id} accessibilityRole="checkbox" accessibilityLabel={[task.title, due, note].filter(Boolean).join(', ')}
              accessibilityState={{ checked: on, disabled: kept }} aria-checked={on} disabled={kept}
              onPress={() => toggle(row)}
              style={({ pressed }) => [
                styles.row,
                index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                cursor.focusedId === task.id && { backgroundColor: colors.accentSoft, borderRadius: radius.sm },
                { opacity: kept ? 0.5 : pressed ? 0.6 : 1 },
              ]}>
              <SelectBox selected={on} />
              <View style={styles.text}>
                <Txt variant="taskTitle" numberOfLines={2}>{task.title}</Txt>
                <View style={styles.detail}>
                  <Txt variant="small" tone="muted">{due}</Txt>
                  {note ? <Txt variant="small" tone="muted">{note}</Txt> : null}
                </View>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <Button label={copy.confirm(count)} kind="danger" disabled={!count} {...held(confirm)} style={styles.confirm} />
    </>
  );
}

const styles = StyleSheet.create({
  none: { textAlign: 'center', paddingVertical: space.xxl },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  hint: { flex: 1 },
  all: { minHeight: 44, justifyContent: 'center' },
  list: { maxHeight: 420 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.xs, paddingVertical: space.sm },
  text: { flex: 1, gap: 2 },
  detail: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  confirm: { marginTop: space.md, minHeight: 52 },
});
