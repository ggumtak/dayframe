import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';

import { UpcomingScreen, type UpcomingView } from '@/app/(tabs)/upcoming';
import { SortScrollContext, sortableTrace, useSortScroll } from '@/components/SortableList';
import { SectionCard } from '@/components/ui';
import { keys, writes } from '@/data/keys';
import { BucketList } from '@/features/bucket/BucketList';
import { SubtaskMenu } from '@/features/tasks/SubtaskMenu';
import { type TaskListModel, TaskRows } from '@/features/tasks/TaskList';
import { arrangeTodayEntries } from '@/features/tasks/todayOrder';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { TodayList, type TodayListEntry } from '@/features/today/TodayList';
import { deviceTimeZone } from '@/lib/dates';
import type { Habit, Task } from '@/lib/shared';
import { CARD_GAP, useTheme } from '@/theme';

import { MeditationCheck } from './MeditationCheck';
import { isMeditationStep } from './meditationSteps';
import { TransferCheck } from './TransferCheck';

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
  if (run === 'checklist') return <CompletionCheck key={run} checklist />;
  if (run === 'bucket' || run === 'bucket2') {
    return <BucketList key={run} owner={'self-check-' + run} />;
  }
  if (run === 'transfer-export' || run === 'transfer-import' || run === 'transfer-restart' || run === 'transfer-rows') {
    return <TransferCheck key={run} step={run} task={TASKS[0]} habit={HABITS[0]} />;
  }
  const meditation = run?.replace(/^meditation-/, '') ?? '';
  if (meditation !== run && isMeditationStep(meditation)) return <MeditationCheck key={run} step={meditation} />;
  if (run === 'completion') return <CompletionCheck />;
  if (run === 'calendar') return <CalendarCheck />;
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
  const { metrics, context, scrollEnabled, onScroll, onLayout, onContentSizeChange } = useSortScroll(scrollRef);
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
            onLayout={onLayout} onContentSizeChange={onContentSizeChange}
            onScrollEndDrag={({ nativeEvent }) => log(`scroll run=${run} y=${Math.round(nativeEvent.contentOffset.y)}`)}
            onMomentumScrollEnd={({ nativeEvent }) => log(`scroll run=${run} y=${Math.round(nativeEvent.contentOffset.y)}`)}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            refreshControl={<RefreshControl enabled={scrollEnabled} refreshing={false} onRefresh={() => {}} tintColor={colors.accent} colors={[colors.accent]} />}>
            <View style={styles.cards}>
              {/* A card above the list, as 지난 일 sits above 할 일's list: the lifted row must draw over it. */}
              <SectionCard title="Earlier" />
              <SectionCard>
                <TodayList
                  compact habitCue={{ kind: 'habit', id: 'e', label: '다음' }}
                  entries={entries} model={model} habitDetails={NO_DETAILS} habitDates={DATES} onReorder={onReorder}
                  onStartSelect={(item: Task) => log(`hold run=${run} key=${item.id}`)} />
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

const sample = Array.from({ length: 157 }, (_, i) => task('smoke-' + i, 'Schedule ' + (i + 1)));

// Exercise Upcoming itself. Supply a signed-in day's rows and the view preference in memory
// so switching views never requires a session, fetches data or writes an account preference.
function CalendarCheck() {
  const [client] = useState(() => {
    const store = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
    const due_at = new Date().toISOString();
    const timezone = deviceTimeZone();
    store.setQueryData(keys.tasks, sample.map((item, position) => ({ ...item, due_at, timezone, position })));
    return store;
  });
  const [view, setView] = useState<UpcomingView>('week');
  const pressed = useRef<number | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const elapsed = pressed.current === null ? '' : ' jsFrameMs=' + (Date.now() - pressed.current);
      log(`ready run=calendar view=${view}${elapsed}`);
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);
  return (
    <QueryClientProvider client={client}>
      <UpcomingScreen view={view} setStoredView={(next) => { pressed.current = Date.now(); setView(next); }} />
    </QueryClientProvider>
  );
}

// The same checkbox, sortable rows, completion flow and undo toast as Today. Only the two writes
// are simulated, in a private, non-persisted client. Never point a test action at the account API.
const ignore = () => {};
const child = { ...task('child', 'Checklist step'), parent_task_id: TASKS[1].id };
const checklistRows = [...TASKS, child];
function CompletionCheck({ checklist = false }: { checklist?: boolean }) {
  const initial = checklist ? checklistRows : sample;
  const [rows, setRows] = useState(initial);
  const [client] = useState(() => {
    const store = new QueryClient({ defaultOptions: { queries: { enabled: false }, mutations: { networkMode: 'always', retry: false } } });
    store.setMutationDefaults(writes.completeTask, {
      mutationFn: async ({ id }: { id: string }) => {
        if (checklist) log('complete run=checklist key=' + id);
        setRows(list => list.filter(row => row.id !== id));
      },
    });
    store.setMutationDefaults(writes.reopenTask, {
      mutationFn: async (item: Task) => {
        if (checklist) log('undo run=checklist key=' + item.id);
        setRows(list => initial.filter(row => list.includes(row) || row.id === item.id));
        return item;
      },
    });
    return store;
  });
  return (
    <QueryClientProvider client={client}>
      <CompletionList rows={rows} checklist={checklist} />
    </QueryClientProvider>
  );
}

function CompletionList({ rows, checklist }: { rows: Task[]; checklist: boolean }) {
  const { complete } = useTaskFlow();
  const [menu, setMenu] = useState<Task | null>(null);
  const open = checklist && rows.includes(child);
  const model = useMemo<TaskListModel>(() => ({
    children: new Map(open ? [[child.parent_task_id, [child]]] : []),
    completedChildren: new Map(checklist && !open ? [[child.parent_task_id, [{ ...child, completed_at: NOW }]]] : []),
    progress: new Map(checklist ? [[child.parent_task_id, { completed: open ? 0 : 1, open: open ? 1 : 0, total: 1 }]] : []),
    projectNames: new Map(), expanded: new Set(checklist ? [child.parent_task_id] : []),
    open: ignore, toggleSubtasks: ignore, addSubtask: ignore, complete, remove: ignore, reopen: ignore,
    reorder: ignore, setScheduling: ignore, setMenu,
  }), [checklist, complete, open]);
  useEffect(() => {
    if (checklist) log('ready run=checklist open=' + open + ' menu=' + !!menu);
    else log('sample count=' + rows.length + ' first=' + rows[0]?.id + ' second=' + rows[1]?.id);
  }, [rows, checklist, open, menu]);
  return (
    <View style={styles.host}>
      <ScrollView style={checklist && { maxHeight: 440 }}
        onScrollEndDrag={e => log((checklist ? 'scroll run=checklist y=' : 'sample scroll=') + Math.round(e.nativeEvent.contentOffset.y))}>
        <SectionCard>
          <TaskRows tasks={checklist ? TASKS : rows} model={model} variant="today" badge={{ id: rows[0]?.id, label: '다음' }}
            onOrderChange={ignore} />
        </SectionCard>
      </ScrollView>
      {checklist ? <SubtaskMenu task={menu} onClose={() => setMenu(null)} /> : null}
    </View>
  );
}
