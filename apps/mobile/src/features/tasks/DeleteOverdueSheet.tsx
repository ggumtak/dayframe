import { useMutationState } from '@tanstack/react-query';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { Button, SelectBox, Sheet, Txt } from '@/components/ui';
import { isTaskHidden, useCompletedTasks, useTaskActions, useTasks } from '@/data/tasks';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { dueBucket, formatDue } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { type OverdueRow, overdueRows, rowCheck, tickAll, type Ticks, toggleRow, visibleRows } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { completeOverdue, deleteOverdue } from './taskRemoval';
import { useTaskFlow } from './useTaskFlow';

const rowId = (row: OverdueRow) => row.task.id;
/** Long enough for the second tap of a double tap. */
const SETTLE_MS = 600;

/**
 * 모두 완료, 모두 삭제 and 선택 삭제 for the overdue rows a screen shows. `visible` is false while they are not shown: in a closed
 * sheet and during multi-select, whose own selection they would not know of. An open picker closes with them.
 */
export function useOverdueDelete(shown: readonly Task[], visible = true) {
  const actions = useTaskActions();
  const flow = useTaskFlow();
  const { dayStartHour } = usePersonalPrefs();
  const { data: open } = useTasks();
  const { data: completed } = useCompletedTasks();
  const [picked, setPicked] = useState<OverdueRow[] | null>(null);
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  // A closing sheet stays mounted for its animation, and a press begun before that still ends on its button.
  const gone = useRef(false);
  const closing = useRef(false);
  useLayoutEffect(() => {
    gone.current = !visible;
    if (!visible) closing.current = true;
  }, [visible]);
  if (!visible && picked) setPicked(null);
  const close = () => { closing.current = true; setPicked(null); };
  return {
    pick: () => {
      if (gone.current) return;
      closing.current = false;
      setPicked(overdueRows(shown, { open, completed }, task => dueBucket(task, dayStartHour) === 'overdue'));
    },
    completeAll: () => {
      if (gone.current) return;
      setSettling(true);
      completeOverdue(flow, shown);
    },
    deleteAll: () => {
      if (gone.current) return;
      setSettling(true);
      deleteOverdue(actions, overdueRows(shown, { open, completed }));
    },
    layer: (
      <>
        {/* A second tap must not land on the row that replaces the button. */}
        {settling ? <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} /> : null}
        <Sheet visible={!!picked} onClose={close} title={copy.title}>
          {picked ? <DeleteOverdueList rows={picked} closing={closing} onClose={close} /> : null}
        </Sheet>
      </>
    ),
  };
}

/** The rows stay as they were when the sheet opened. One whose task has changed since is disabled and unticked. */
export function DeleteOverdueList({ rows, closing, onClose }: {
  rows: readonly OverdueRow[];
  closing: RefObject<boolean>;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const actions = useTaskActions();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const { data: open } = useTasks();
  const { data: completed } = useCompletedTasks();
  const pending = useMutationState({
    filters: { mutationKey: ['write'], status: 'pending' },
    select: m => ({ mutationKey: m.options.mutationKey, status: m.state.status, variables: m.state.variables }),
  });
  const takes = useMemo(() => {
    const check = rowCheck({ open, completed, pending, hidden: isTaskHidden });
    return new Map(rows.map(row => [row, check(row)]));
  }, [rows, open, completed, pending]);
  const can = (row: OverdueRow) => !!takes.get(row);
  const [ticks, setTicks] = useState<Ticks>(() => tickAll(rows, row => !row.nested && can(row)));
  const lost = rows.filter(row => ticks.get(rowId(row)) && !can(row));
  if (lost.length) setTicks(new Map([...ticks, ...lost.map(row => [rowId(row), false] as const)]));
  const listed = useMemo(() => visibleRows(rows, ticks), [rows, ticks]);
  const choices = listed.filter(can);
  const chosen = choices.filter(row => ticks.get(rowId(row)));
  const count = chosen.length;
  const all = choices.length === count;
  const cursor = useListCursor(listed, rowId, { scrollRef, estimatedRowHeight: 60 });

  const toggle = (row: OverdueRow) => {
    if (!can(row)) return;
    haptic.tap();
    setTicks(toggleRow(rows, ticks, row));
  };
  const toggleAll = () => {
    haptic.tap();
    setTicks(all ? new Map() : tickAll(listed, can));
  };
  const confirm = () => {
    if (!count || closing.current) return;
    deleteOverdue(actions, chosen);
    onClose();
  };

  useKeyHandler(event => {
    if (event.editing || matchesCombo(event, 'escape')) return false;
    // What lies under a closing sheet must not take its keys.
    if (closing.current) return true;
    if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) cursor.move(1);
    else if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) cursor.move(-1);
    else if (event.repeat) return true;
    else if (matchesCombo(event, 'mod+enter')) confirm();
    else if (matchesCombo(event, 'mod+a')) toggleAll();
    else if (cursor.focusedItem && (matchesCombo(event, 'x') || matchesCombo(event, 'space'))) toggle(cursor.focusedItem);
    return true;
  }, { priority: KEY_PRIORITY.sheet });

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
        {listed.map((row, index) => {
          const { task } = row;
          const size = takes.get(row) ?? 0, kept = !size, on = !kept && !!ticks.get(task.id);
          const note = kept ? copy.keptRow : row.effect === 'skip' ? copy.repeats
            : size > 1 ? copy.subtasks(size - 1) : null;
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
      <Button label={copy.confirm(count)} kind="danger" disabled={!count} onPress={confirm} style={styles.confirm} />
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  hint: { flex: 1 },
  all: { minHeight: 44, justifyContent: 'center' },
  list: { maxHeight: 420 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.xs, paddingVertical: space.sm },
  text: { flex: 1, gap: 2 },
  detail: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  confirm: { marginTop: space.md, minHeight: 52 },
});
