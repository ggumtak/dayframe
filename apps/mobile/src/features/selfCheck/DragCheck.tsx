import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, RefreshControl, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { SortScrollContext, sortableTrace, useSortScroll } from '@/components/SortableList';
import { SectionCard } from '@/components/ui';
import type { TaskListModel } from '@/features/tasks/TaskList';
import { arrangeTodayEntries } from '@/features/tasks/todayOrder';
import { TodayList, type TodayListEntry } from '@/features/today/TodayList';
import type { Habit, Task } from '@/lib/shared';
import { CARD_GAP, useTheme } from '@/theme';

// Smoke-test builds only (EXPO_PUBLIC_SELF_CHECK=1; the root layout leaves this module out of every other build).
// `adb shell am start -d dayframe:///self-check-drag?run=N` opens the production rows of 오늘 with sample tasks and
// habits, inside the app's own root (gesture root, key scope, providers, stack); .github/scripts/android-smoke-test.sh then drives them with real touches and reads these lines.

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

// Sixteen rows, more than the list's viewport holds, so the edge auto-scroll has somewhere to go: Alpha…Delta (tasks),
// Echo, Foxtrot (habits), then ten more tasks g…p, in that order.
const MORE = ['Golf', 'Hotel', 'India', 'Juliett', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa'];
const TASKS = [
  task('a', 'Alpha'), task('b', 'Bravo'), task('c', 'Charlie'), task('d', 'Delta'),
  ...MORE.map((title) => task(title[0].toLowerCase(), title)),
];
const HABITS = [habit('e', 'Echo'), habit('f', 'Foxtrot')];
const START_ORDER = ['a', 'b', 'c', 'd', 'habit:e', 'habit:f', ...MORE.map((title) => title[0].toLowerCase())];
const DATES = new Map([['Asia/Seoul', '2026-12-02']]);
const NO_DETAILS = new Map() as Parameters<typeof TodayList>[0]['habitDetails'];
/** Short keys for the log: a…d are the tasks, e and f the habits. */
const short = (key: string) => key.replace('habit:', '');

/** The route `/self-check-drag?run=N` (app/self-check-drag.tsx): each run starts over from the sample order. */
export function DragCheckScreen() {
  const { run } = useLocalSearchParams<{ run?: string }>();
  const runNumber = Number(run ?? 0) || 0;
  return <DragCheckSurface key={runNumber} run={runNumber} />;
}

function DragCheckSurface({ run }: { run: number }) {
  const { colors } = useTheme();
  // Before the rows mount: they read it when they build their gestures.
  useState(() => {
    sortableTrace.log = (line) => log(`trace run=${run} ${line}`);
    return null;
  });
  const [order, setOrder] = useState<string[]>(START_ORDER);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const { metrics, context, scrollEnabled, onScroll } = useSortScroll(scrollRef);
  const entries = useMemo(() => arrangeTodayEntries(TASKS, HABITS, order), [order]);

  useEffect(() => {
    log(`ready run=${run} order=${entries.map((entry) => short(entry.key)).join(',')}`);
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

  const onReorder = (next: TodayListEntry[], moved: TodayListEntry) => {
    setOrder(next.map((entry) => entry.key));
    log(`drop run=${run} order=${next.map((entry) => short(entry.key)).join(',')} moved=${short(moved.key)} `
      + `index=${next.indexOf(moved)} count=${next.length} scrollY=${Math.round(metrics.current.y)}`);
  };

  // Laid out like 할 일: a fixed bar above the list (the app bar, date strip and routine bar), the list in a viewport, and
  // a fixed area under it (the tab bar), so both edges of the list sit inside the screen.
  return (
    <View style={[styles.host, { backgroundColor: colors.background }]}>
      <View accessible accessibilityLabel="drag-check-bar" style={[styles.bar, { backgroundColor: colors.surface }]} />
      <SortScrollContext.Provider value={context}>
        <KeyboardAvoidingView behavior="padding" style={styles.viewport} accessible={false}>
          <View accessible accessibilityLabel="drag-check-list" pointerEvents="none" style={StyleSheet.absoluteFill} />
          <ScrollView
            ref={scrollRef} scrollEventThrottle={16} scrollEnabled={scrollEnabled} onScroll={onScroll}
            onContentSizeChange={(_w, h) => scrollRef.current?.measureInWindow((_x, _y, _width, height) => {
              metrics.current.max = Math.max(0, h - height);
            })}
            onScrollEndDrag={({ nativeEvent }) => log(`scroll run=${run} y=${Math.round(nativeEvent.contentOffset.y)}`)}
            onMomentumScrollEnd={({ nativeEvent }) => log(`scroll run=${run} y=${Math.round(nativeEvent.contentOffset.y)}`)}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            refreshControl={<RefreshControl refreshing={false} onRefresh={() => {}} tintColor={colors.accent} colors={[colors.accent]} />}>
            <View style={styles.cards}>
              {/* A card above the list, as 지난 일 sits above 할 일's list: the lifted row must draw over it. */}
              <SectionCard title="Earlier" />
              <SectionCard>
                <TodayList
                  entries={entries} model={model} habitDetails={NO_DETAILS} habitDates={DATES} onReorder={onReorder}
                  onStartSelect={(item: Task) => log(`hold run=${run} key=${item.id}`)}
                  onHoldHabit={(item: Habit) => log(`hold run=${run} key=${item.id}`)} />
              </SectionCard>
              <SectionCard title="Done" />
              <View style={styles.filler} />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SortScrollContext.Provider>
      <View style={styles.footer} />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, paddingTop: 40 },
  bar: { height: 56 },
  viewport: { height: 360 },
  footer: { flex: 1 },
  content: { paddingBottom: 24 },
  cards: { gap: CARD_GAP, paddingTop: 2 },
  filler: { height: 120 },
});
