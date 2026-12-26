import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { Button, SelectBox, Sheet, Txt } from '@/components/ui';
import { useCompletedTasks, useTaskActions, useTaskIndex } from '@/data/tasks';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDue, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { heldPress, overduePlan, type OverdueRow, overdueRows, stillListed } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deleteAllOverdue, deleteOverdue, SECOND_TAP_MS } from './taskRemoval';

const rowId = (row: OverdueRow) => row.task.id;

/** The two ways to clear 지난 일 for a screen: `deleteAll` at one tap, `pick` in a sheet. The screen renders `layer` last. */
export function useOverdueDelete() {
  const actions = useTaskActions();
  const [picking, setPicking] = useState<readonly Task[] | null>(null);
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), SECOND_TAP_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  const closing = useRef(false);
  const close = () => {
    closing.current = true;
    setPicking(null);
  };
  return {
    picking: !!picking,
    pick: (overdue: readonly Task[]) => {
      closing.current = false;
      setPicking(overdue);
    },
    deleteAll: (overdue: readonly Task[]) => {
      setSettling(true);
      deleteAllOverdue(overdue.map((task) => task.id), actions);
    },
    layer: (
      <>
        {/* The button leaves with its tasks and the list moves up: a second tap must not land on what took its place. */}
        {settling ? <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} /> : null}
        <Sheet visible={!!picking} onClose={close} title={copy.title}>
          {picking ? <DeleteOverdueList overdue={picking} closing={closing} onClose={close} /> : null}
        </Sheet>
      </>
    ),
  };
}

/**
 * 지난 할 일 삭제: every overdue task ticked, one button that names how many go, and nothing happens before it. Also a page
 * of 일정 분산. The rows are the ones overdue as it opens; later ones are not added.
 */
export function DeleteOverdueList({ overdue, closing, onClose }: {
  overdue: readonly Task[];
  /** Set as soon as the sheet starts to close: the list stays drawn, with its keys, until it has slid away. */
  closing: RefObject<boolean>;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { tasks } = useTaskIndex();
  const { data: completed } = useCompletedTasks();
  const actions = useTaskActions();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [listed, setListed] = useState<readonly string[]>(() => overdueRows(
    overdue.map((task) => task.id), { open: tasks, completed, now: Temporal.Now.instant(), dayStartHour },
  ).map(rowId));
  // Also those that cannot go: one may only be waiting for the finished tasks to load.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(listed));
  // Read again whenever the lists change: one finished or moved on another phone leaves the sheet and the count. The count
  // is that of the very plan the button carries out.
  const { rows, going } = useMemo(() => {
    const lists = { open: tasks, completed, now: Temporal.Now.instant(), dayStartHour };
    const plan = overduePlan(listed, ticked, lists);
    return { rows: overdueRows(listed, lists), going: new Set([...plan.remove, ...plan.skip].map((task) => task.id)) };
  }, [listed, ticked, tasks, completed, dayStartHour]);
  const left = stillListed(listed, ticked, rows);
  if (left !== listed) setListed(left);
  const isKept = (row: OverdueRow) => row.effect === 'keep' || (ticked.has(row.task.id) && !going.has(row.task.id));
  const choices = rows.filter((row) => row.effect !== 'keep');
  const count = going.size;
  const all = choices.every((row) => ticked.has(row.task.id));
  const cursor = useListCursor(rows, rowId, { scrollRef, estimatedRowHeight: 60 });

  const toggle = (row: OverdueRow) => {
    if (isKept(row)) return;
    haptic.tap();
    setTicked((current) => {
      const next = new Set(current);
      if (!next.delete(row.task.id)) next.add(row.task.id);
      return next;
    });
  };
  const toggleAll = () => {
    haptic.tap();
    setTicked(new Set(all ? [] : listed));
  };
  const [held] = useState(heldPress);
  const confirm = () => {
    // The button and the keys are still there while the sheet slides away.
    if (!count || closing.current) return;
    // Exactly those that were counted: a row that could not go then stays, even if it could by now.
    deleteOverdue(listed, going, actions);
    onClose();
  };

  useKeyHandler(
    (event) => {
      // Escape is the sheet's own: back or close.
      if (event.editing || matchesCombo(event, 'escape')) return false;
      if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) cursor.move(1);
      else if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) cursor.move(-1);
      else if (event.repeat) return true;
      else if (matchesCombo(event, 'mod+enter')) confirm();
      else if (matchesCombo(event, 'mod+a')) toggleAll();
      else if (cursor.focusedItem && (matchesCombo(event, 'x') || matchesCombo(event, 'space'))) toggle(cursor.focusedItem);
      return true;
    },
    { priority: KEY_PRIORITY.sheet },
  );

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
          const on = going.has(task.id), kept = isKept(row);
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
