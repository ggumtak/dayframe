import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, RefreshControl, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { SortScrollContext, sortableTrace, useSortScroll } from '@/components/SortableList';
import { SectionCard } from '@/components/ui';
import { TodayHabits } from '@/features/habits/TodayHabits';
import { type TaskListModel, TaskRows } from '@/features/tasks/TaskList';
import type { Habit, Task } from '@/lib/shared';
import { CARD_GAP, useTheme } from '@/theme';

// Smoke-test builds only (EXPO_PUBLIC_SELF_CHECK=1; the root layout leaves this module out of every other build).
// `adb shell am start -d dayframe://self-check-drag?run=N` lays the production rows of 오늘 over the app with sample
// tasks and habits; .github/scripts/android-smoke-test.sh then drives them with real touches and reads these lines.

const TAG = 'DAYFRAME_SELF_CHECK_DRAG';
const log = (line: string) => console.log(`${TAG} ${line}`);

const NOW = '2026-12-02T00:00:00Z';
const task = (id: string, title: string): Task => ({
  id, user_id: 'self-check', created_at: NOW, updated_at: NOW, project_id: null, section_id: null, parent_task_id: null,
  title, notes: null, priority: 4, position: 0, due_at: null, all_day: true, timezone: 'Asia/Seoul', recurrence_rule: null,
  recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null,
  duration_minutes: null, completed_at: null,
} as Task);
const habit = (id: string, name: string): Habit => ({
  id, user_id: 'self-check', created_at: NOW, updated_at: NOW, name, cadence: 'daily', target_count: 1,
  timezone: 'Asia/Seoul', start_date: '2026-01-01', archived_at: null,
} as Habit);

const TASKS = [task('a', 'Alpha'), task('b', 'Bravo'), task('c', 'Charlie'), task('d', 'Delta')];
const HABITS = [habit('e', 'Echo'), habit('f', 'Foxtrot')];
const DATES = new Map([['Asia/Seoul', '2026-12-02']]);
const NO_DETAILS = new Map() as Parameters<typeof TodayHabits>[0]['details'];

function runOf(url: string | null | undefined): number | null {
  if (!url || !url.includes('self-check-drag')) return null;
  const match = /run=(\d+)/.exec(url);
  return match ? Number(match[1]) : 0;
}

/** Mounted by the root layout in smoke-test builds; shows nothing until the self-check link arrives. */
export function DragCheckHost() {
  const [run, setRun] = useState<number | null>(null);
  useEffect(() => {
    void Linking.getInitialURL().then((url) => {
      const next = runOf(url);
      if (next !== null) setRun(next);
    });
    const subscription = Linking.addEventListener('url', ({ url }) => {
      const next = runOf(url);
      if (next !== null) setRun(next);
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    sortableTrace.log = run === null ? null : (line) => log(`trace run=${run} ${line}`);
  }, [run]);
  if (run === null) return null;
  // A fresh mount per run: the sample order and the scroll position start over.
  return <DragCheckSurface key={run} run={run} />;
}

function DragCheckSurface({ run }: { run: number }) {
  const { colors } = useTheme();
  const [tasks, setTasks] = useState(TASKS);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const { metrics, context, scrollEnabled, onScroll } = useSortScroll(scrollRef);
  const order = useMemo(() => [...tasks.map((item) => item.id), ...HABITS.map((item) => item.id)], [tasks]);

  useEffect(() => {
    log(`ready run=${run} order=${order.join(',')}`);
    // Logged once per run on purpose: the order lines below are what the smoke test compares.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const model = useMemo<TaskListModel>(() => ({
    children: new Map(), completedChildren: new Map(), progress: new Map(), projectNames: new Map(), expanded: new Set(),
    open: (item) => log(`open run=${run} key=${item.id}`),
    toggleSubtasks: () => {}, addSubtask: () => {},
    complete: (item) => log(`complete run=${run} key=${item.id}`),
    remove: (item) => log(`remove run=${run} key=${item.id}`),
    reopen: () => {}, reorder: () => {},
    setScheduling: (item) => { if (item) log(`schedule run=${run} key=${item.id}`); },
    setMenu: (item) => { if (item) log(`menu run=${run} key=${item.id}`); },
  }), [run]);

  const onOrderChange = useCallback((next: Task[]) => {
    setTasks(next);
    log(`drop run=${run} order=${[...next.map((item) => item.id), ...HABITS.map((item) => item.id)].join(',')}`);
  }, [run]);

  return (
    <View style={[StyleSheet.absoluteFill, styles.host, { backgroundColor: colors.background }]}>
      <SortScrollContext.Provider value={context}>
        <KeyboardAvoidingView behavior="padding" style={styles.fill}>
          <ScrollView
            ref={scrollRef} scrollEventThrottle={16} scrollEnabled={scrollEnabled} onScroll={onScroll}
            onContentSizeChange={(_w, h) => scrollRef.current?.measureInWindow((_x, _y, _width, height) => {
              metrics.current.max = Math.max(0, h - height);
            })}
            onScrollEndDrag={({ nativeEvent }) => log(`scroll run=${run} y=${Math.round(nativeEvent.contentOffset.y)}`)}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            refreshControl={<RefreshControl refreshing={false} onRefresh={() => {}} tintColor={colors.accent} colors={[colors.accent]} />}>
            <View style={styles.cards}>
              <SectionCard>
                <TaskRows
                  model={model} tasks={tasks} variant="today" selectedIds={null}
                  onOrderChange={onOrderChange} onStartSelect={(item) => log(`hold run=${run} key=${item.id}`)} />
                <TodayHabits habits={HABITS} details={NO_DETAILS} dates={DATES} asList afterTasks />
              </SectionCard>
              <View style={styles.filler} />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SortScrollContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { zIndex: 1000, elevation: 1000, paddingTop: 96 },
  fill: { flex: 1 },
  content: { paddingBottom: 120 },
  cards: { gap: CARD_GAP, paddingTop: 2 },
  filler: { height: 1600 },
});
