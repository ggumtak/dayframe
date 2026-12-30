import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, FlatList, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { accountRpc, refreshAccount, useRecovery } from '@/features/sync/assistantSave';
import { restoreRotation, workoutBackupKey, routinesKey, readWorkout } from '../../../../../packages/shared/workout';
import { Button, Card, Header, Icon, Loading, safeBack, Screen, Segmented, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { useAddShortcut, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { accessWorkouts, onRecordChange, retryWorkouts, workoutJournal, workoutSnapshot } from '@/features/sync/storage';
import { BackToRecords } from '@/features/records/BackToRecords';
import { Action, Link, Option, Parts, SortPanel, styles, Way } from '@/features/workout/Controls';
import type { PlanItem, SessionLog } from '../../../../../packages/shared/workoutProgram';
import { copy as programCopy } from '@/features/workout/program/copy';
import { historyEntry } from '@/features/workout/program/live';
import { PlanRow, ProgramHome, RoutineToggle } from '@/features/workout/program/ProgramHome';
import { usePrograms } from '@/features/workout/program/usePrograms';
import { WorkoutEditor } from '@/features/workout/program/WorkoutEditor';
import { MissingRoutineDrafts } from '@/features/workout/RoutineEditor';
import { type Draft, type Entry, exerciseInfo, nextRoutine, openDraft, uid } from '@/features/workout/model';
import {
  createHistorySelector, createWorkoutSelector, liveOf, orderRoutines, otherOrders, restoreEntry, routines,
  saveEntry, tipsOf, type WorkoutBook, workoutPrefix,
} from '@/features/workout/state';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { onBack } from '@/lib/back';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, formatDate, formatTime, logicalDateForInstant, type PlainDate, Temporal } from '@/lib/dates';
import { useTabScrollTop } from '@/lib/tabScroll';
import { withJosa } from '@/lib/josa';
import { sayDone } from '@/lib/say';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

export default function WorkoutTab() {
  const { account } = useSession();
  return account ? <Workout key={account.id} owner={account.id} /> : null;
}

const RestoreRotation = memo(function RestoreRotation({ owner, book }: { owner: string; book: WorkoutBook }) {
  const backup = useRecovery(owner, workoutBackupKey);
  const [confirm, setConfirm] = useState<number>();
  const [busy, setBusy] = useState(false);
  const row = book.get(routinesKey);
  const copy = backup?.payload as { version?: number; revision?: number; previous?: unknown } | undefined;
  const previous = useMemo(() => {
    if (copy?.version !== 1 || typeof copy.revision !== 'number' || !Number.isSafeInteger(copy.revision) || copy.revision < 0) return;
    try { return readWorkout(routinesKey, copy.previous); } catch { return; }
  }, [copy]);
  if (!row?.base || !previous || !copy) return null;
  if (row.pending || Number(copy.revision) !== row.revision - 1) {
    return <Txt variant="small" tone="muted">새로 수정한 루틴이 있어 이전 루틴으로 되돌릴 수 없어요.</Txt>;
  }
  const names = previous.rows.flatMap(r => 'deleted' in r ? [] : [r.name]).slice(0, 12);
  async function restore() {
    if (busy || !row || !previous || confirm !== row.revision || workoutSnapshot(owner)?.get(routinesKey) !== row) return;
    setBusy(true);
    try {
      const page = restoreRotation(readWorkout(routinesKey, row.base), previous);
      const revision = await accountRpc(owner, 'dayframe_save_workout_routines', { expected: row.revision, page });
      if (revision !== row.revision + 1) throw new Error('Changed');
      const pulled = await refreshAccount(owner).then(() => true, () => false);
      if (pulled) sayDone('운동 루틴을 되돌렸어요.');
      else showToast('복원했어요. 동기화를 기다리고 있어요.', { why: 'background' });
    } catch { showToast('동기화 후 루틴을 확인해 주세요.', { tone: 'error' }); }
    finally { setBusy(false); }
  }
  return <>
    <Option label="AI가 바꾸기 전 루틴 복원" run={() => { if (!busy) setConfirm(row.revision); }} />
    <ConfirmSheet visible={confirm === row.revision} title="이전 루틴으로 바꿀까요?"
      message={withJosa(names.join(' → ') || '빈 루틴 목록', '으로/로') + ' 되돌리고 현재 목록을 보관해요.'}
      confirmLabel="복원" confirmKind="primary" icon="rotate-ccw" onClose={() => setConfirm(undefined)} onConfirm={() => void restore()} />
  </>;
});

type WorkoutItem = Entry | SessionLog | PlanItem;

function Workout({ owner }: { owner: string }) {
  const focused = useScreenFocused();
  useScreenContext('workout', focused);
  useAssistantSource(focused, { screen: 'workout' });
  const selectBook = useMemo(() => createWorkoutSelector(), []);
  const read = useCallback(() => selectBook(workoutSnapshot(owner)), [owner, selectBook]);
  const subscribe = useCallback((notify: () => void) => onRecordChange(workoutPrefix(owner), notify), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [opened, open] = useState<{ draft: Draft; entry?: Entry; record?: SessionLog }>();
  const [unread, askUnread] = useState<Entry>();
  const edit = opened?.draft;
  // A read that ends after something else was opened or closed is dropped.
  const turn = useRef(0);
  const [all, showAll] = useState(false);
  const journal = useMemo(() => workoutJournal(owner), [owner]);
  const editEntry = useCallback((entry: Entry, record?: SessionLog) => {
    const at = ++turn.current;
    if (!entry.start) return open({ draft: openDraft(entry, false, []), entry });
    void journal.readHistory(entry).then(resumed => {
      if (at !== turn.current) return;
      if (resumed) showToast('작성 중이던 기록을 불러왔어요.', { why: 'unseen' });
      open({ draft: resumed ?? openDraft(entry, false, []), entry, record });
    }).catch(() => {
      // Its page does not open without what was being written, but the record itself can still be deleted.
      if (at === turn.current) showToast('운동 기록을 불러오지 못했어요.', { tone: 'error',
        ...(record ? {} : { actionLabel: '기록 삭제', onAction: () => askUnread(entry) }) });
    });
  }, [journal]);
  const { dayStartHour: dayStart, timeFormat } = usePersonalPrefs();
  const today = useLogicalTodayKey(dayStart);
  const [past, showPast] = useState(false);
  const [sort, sorting] = useState(false);
  const scroll = useRef<FlatList<WorkoutItem>>(null);
  useTabScrollTop('workout', scroll);
  const regular = useMemo(() => book && liveOf(book), [book]);
  useEffect(() => {
    if (book !== undefined) return;
    let mounted = true;
    void accessWorkouts(owner).catch(() => { if (mounted) fail(true); });
    return () => { mounted = false; };
  }, [owner, book, attempt]);
  const plans = useMemo(() => book ? routines(book) : [], [book]);
  const tips = useMemo(() => book ? tipsOf(book) : new Map(), [book]);
  const selectHistory = useMemo(() => createHistorySelector(), []);
  const logs = useMemo(() => book ? selectHistory(book) : [], [book, selectHistory]);

  const programs = usePrograms(owner, focused, book, logs);
  const { view, pending } = programs;
  const active = regular ?? (view.current?.program ? view.current.draft : undefined);
  // A running workout has the screen to itself. ← and Android's Back lead out of it, and the tabs are there again.
  const navigation = useNavigation();
  const running = !!active && !pending && !!book;
  useLayoutEffect(() => { navigation.setOptions({ tabBarStyle: running ? { display: 'none' } : undefined }); }, [navigation, running]);
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  // A search result opens its session once, and closing that goes straight back to the results.
  const { session, from } = useLocalSearchParams<{ session?: string; from?: string }>();
  const linked = useRef(session);
  const sessionReady = !!book && !pending && !active;
  useEffect(() => {
    const id = linked.current;
    if (!id || !sessionReady) return;
    linked.current = undefined;
    const log = view.logs.find(row => row.id === id);
    const entry = log ? historyEntry(log) : logs.find(row => row.id === id);
    if (entry) editEntry(entry, log);
  }, [sessionReady, view.logs, logs, editEntry]);
  const current = view.active;
  const hero = !past && !programs.legacy && current;
  const showRoutines = !past && (!hero || all);
  const next = useMemo(() => nextRoutine(plans, logs), [plans, logs]);
  const rows = useMemo<WorkoutItem[]>(() => {
    if (past) return [...logs, ...view.logs].sort((a, b) => b.start - a.start);
    if (hero && !all) return hero.day?.items ?? [];
    // The next routine has its own card above, so the list does not say it again.
    return hero ? plans : plans.filter(plan => plan !== next);
  }, [past, logs, view.logs, plans, hero, all, next]);
  const place = useMemo(() => new Map(plans.map((plan, i) => [plan.id, i + 1])), [plans]);
  // 루틴 순서 fills the screen and saves each move, so Back closes it like 완료. A workout open over it takes Back itself.
  const ordering = focused && sort && !active && !edit;
  useEffect(() => {
    if (!ordering) return;
    return onBack(() => { sorting(false); return true; });
  }, [ordering]);
  const change = useCallback((fn: (before: WorkoutBook) => WorkoutBook) => {
    return accessWorkouts(owner, fn).then(() => {});
  }, [owner]);
  const start = programs.regular;
  const free = () => start(null);
  const shut = () => {
    turn.current++;
    open(undefined);
    if (active) { showPast(false); showAll(false); }
    else if (from === 'search') safeBack();
  };
  // What was being written of it stays on the phone, for 실행 취소.
  const remove = (entry: Entry, done?: () => void) =>
    change(b => saveEntry(b, null, entry)).then(() => {
      done?.();
      showToast(entry.start ? '운동 기록을 삭제했어요.' : '루틴을 삭제했어요.', {
        actionLabel: '실행 취소',
        onAction: () => { void change(b => restoreEntry(b, entry)).catch(error); },
      });
      return true;
    }, reason => {
      if (reason instanceof Error && reason.message === 'Workout changed')
        showToast('그사이 내용이 바뀌었어요. 다시 열어 삭제해 주세요.', { why: 'blocked' });
      else error();
      return false;
    });
  /** Which one it is: many records have the same name. */
  const named = (entry: Entry) => {
    if (!entry.start) return entry.name;
    const at = new Date(entry.start);
    return dayLabel(dayOf(entry, dayStart), today) + ' ' + formatTime(at.getHours() * 60 + at.getMinutes(), timeFormat) + ' ' + entry.name;
  };
  const copy = (entry: Entry) => {
    void change(b => saveEntry(b, { ...entry, id: uid(), name: entry.name + ' 복사본' }))
      .then(() => showToast('루틴을 복제했어요.', { why: 'unseen' })).catch(error);
  };
  const create = () => { turn.current++; open({ draft: openDraft(null, false, []) }); };
  useAddShortcut(book && !pending && !active && !edit && !sort && showRoutines ? create : undefined);
  if (!book) return <Screen><Header title="운동" />{book === null || failed ? <Card style={styles.stack}>
    <Txt accessibilityRole="alert">운동 기록을 불러오지 못했어요. 원본은 그대로 두고 있어요.</Txt>
    <Option label="다시 시도" run={() => { fail(false); retryWorkouts(owner); retry(n => n + 1); }} />
  </Card> : <Loading />}</Screen>;
  if (pending) return <Screen><Header title={programCopy.workout} /><Loading /></Screen>;
  const draft = active ?? edit;
  // What was deleted meanwhile can still be written on, and the log of a program stays.
  // The rest acts on the version the page was opened with, not on one it never showed.
  const entry = active || opened?.record ? undefined : opened?.entry;
  const saved = entry && (entry.start ? logs : plans).some(row => row.id === entry.id);
  if (draft) return <Screen>
    <WorkoutEditor key={draft.id} {...{ owner, draft, focused, plans, tips, logs, programs }}
      manage={saved ? { name: named(entry), copy: entry.start ? undefined : () => copy(entry), remove: () => remove(entry, shut) } : undefined}
      record={active ? undefined : opened?.record} live={!!active} close={shut} />
    {/* The tab bar fills this for the other screens. */}
    {running && <View style={{ height: insets.bottom, backgroundColor: colors.surface }} />}
    {programs.sheets()}
  </Screen>;

  if (sort) return <Screen><SortPanel title="루틴 순서" items={plans} keyOf={e => e.id} describe={e => e.name}
    change={order => { void change(b => orderRoutines(b, order(routines(b)))).catch(error); }} close={() => sorting(false)} /></Screen>;

  const max = view.maxima[0]?.date;
  const toggle = <RoutineToggle toggle={() => showAll(false)} />;
  const ways = [
    hero && !all && <Way key="all" icon="list" text={programCopy.routineList} run={() => { showAll(true); scroll.current?.scrollToOffset({ offset: 0 }); }} />,
    showRoutines && plans.length > 1 && <Way key="order" icon="move" text="순서 바꾸기" label="루틴 순서 바꾸기" run={() => sorting(true)} />,
    !programs.failure && <Way key="program" icon="calendar" text={programCopy.program} label={programCopy.switcher} value={hero ? undefined : programCopy.unused}
      run={() => { showAll(false); programs.show('library'); }} />,
    !programs.failure && <Way key="max" icon="award" text={programCopy.best} label={programCopy.maximum}
      value={max ? dayLabel(max, today) : programCopy.noRecord} run={() => programs.show('max')} />,
  ].filter(Boolean);
  return <Screen>
    <Header title="운동" left={from === 'search' ? <BackToRecords /> : undefined} right={<View style={styles.row}>
      <AssistantButton />
      <Action icon="settings" label="설정" run={() => router.push('/settings')} />
    </View>} />
    <FlatList ref={scroll} data={rows} keyExtractor={entryKey} contentContainerStyle={[styles.pad, { gap: space.sm }]}
      ListHeaderComponent={<View style={styles.stack}>
      <Segmented value={past ? 'history' : 'plans'} options={[{ value: 'plans', label: programCopy.workout }, { value: 'history', label: programCopy.history }]}
        onChange={v => { turn.current++; showPast(v === 'history'); }} />
      {(view.protected || programs.failure || programs.detached) && <Card style={styles.stack}>
        <Txt accessibilityRole="alert" tone="muted">{programs.detached ? programCopy.recovery : programCopy.protected}</Txt>
        {programs.detached ? <Link text={programCopy.recover} run={programs.recover} /> :
          <Link text={programCopy.retry} run={programs.retryRead} />}
      </Card>}
      {view.conflicts && <Txt tone="muted">{programCopy.conflicts}</Txt>}
      {hero && <ProgramHome current={hero} choose={() => programs.show({ days: hero })} skip={programs.skip}
        begin={() => programs.begin(hero)} free={free} />}
      {!past && !hero && next && <NextRoutine entry={next} place={plans.length > 1 ? place.get(next.id) : undefined} open={editEntry} {...{ start, free }} />}
      {hero && all && !plans.length && toggle}
      {hero && !all && hero.day && <View style={[styles.line, { paddingHorizontal: 12 }]}>
        <Txt variant="section" accessibilityRole="header" style={styles.fill}>{hero.done ? programCopy.nextDay : programCopy.today}</Txt>
        {hero.day.items.some(item => item.type === 'exercise') &&
          <Txt variant="smallStrong" tone="muted">{programCopy.four}</Txt>}
      </View>}
      {(past ? !rows.length : showRoutines && !plans.length) ? <Card style={styles.stack}>
        <Txt tone="muted">{past ? '아직 운동 기록이 없어요.' : '아직 저장한 루틴이 없어요.'}</Txt>
        {!past && <Button icon="plus" label="새 루틴" onPress={create} />}
        {!past && !hero && <Button kind="ghost" label={programCopy.startFree} onPress={free} />}
      </Card> : showRoutines && <View style={[styles.wrap, { paddingLeft: hero ? 0 : 12, paddingRight: 6, justifyContent: 'space-between' }]}>
        {hero ? toggle : <Txt variant="section" accessibilityRole="header">다른 루틴</Txt>}
        <Link text="+ 새 루틴" label="새 루틴" run={create} />
      </View>}
      </View>}
      renderItem={({ item }) => {
        if ('type' in item) return <PlanRow item={item} open={programs.openWeeks} />;
        if ('date' in item) return <ProgramLog log={item} today={today} open={editEntry} />;
        return <RoutineRow entry={item} place={place.get(item.id)} open={editEntry} {...{ past, today, dayStart, start }} />;
      }}
      ListFooterComponent={<View style={styles.stack}>
      {showRoutines && <MissingRoutineDrafts owner={owner} plans={plans} programs={view.readable} focused={focused} open={editEntry} />}
      {!past && ways.length > 0 && <Card style={{ padding: 0 }}>{ways}</Card>}
      {showRoutines && <RestoreRotation owner={owner} book={book} />}
      {showRoutines && otherOrders(book).map((order, i) =>
        <Option key={i} label={'보관한 순서 · ' + order.map(e => e.name).join(' → ')}
          run={() => { void change(b => orderRoutines(b, order, true)).catch(error); }} />)}
      </View>} />
    {programs.sheets()}
    <ConfirmSheet visible={!!unread} title={unread ? named(unread) + ' 기록을 삭제할까요?' : ''}
      onConfirm={() => { if (unread) void remove(unread); }} onClose={() => askUnread(undefined)} />
  </Screen>;
}

const error = () => showToast('저장하지 못했어요. 다시 시도해 주세요.', { tone: 'error' });
const entryKey = (entry: WorkoutItem) => ('date' in entry ? 'program/' : 'type' in entry ? 'plan/' : '') + entry.id;
/** The day a workout belongs to, as the rest of the app names it: 어제, 12월 18일 (금). */
const dayLabel = (day: string | PlainDate, today: string) => formatDate(Temporal.PlainDate.from(day), Temporal.PlainDate.from(today));
const dayOf = (entry: Entry, dayStart: number) => logicalDateForInstant(new Date(entry.start).toISOString(), deviceTimeZone(), dayStart)!;
const ProgramLog = memo(function ProgramLog({ log, today, open }: { log: SessionLog; today: string; open: (entry: Entry, record?: SessionLog) => void }) {
  const { colors } = useTheme();
  const sets = log.blocks.flat().flatMap(e => e.sets.filter(s => e.groups.find(g => g.id === s.groupId)?.kind !== 'warmup'));
  const summary = [dayLabel(log.date, today), minutes(log), progress(sets)];
  return <Card style={{ paddingVertical: 6 }}>
    <Pressable accessibilityLabel={programCopy.recordsFor(log.name)} accessibilityRole="button"
      accessibilityValue={{ text: summary.join(', ') }} onPress={() => open(historyEntry(log), log)} style={styles.line}>
      <View style={[styles.fill, { gap: 2 }]}>
        <Txt variant="bodyStrong">{log.name}</Txt>
        <Parts parts={summary} />
      </View>
      <Icon name="chevron-right" color={colors.textMuted} />
    </Pressable>
  </Card>;
});
const names = (entry: Entry) => entry.blocks.flat().slice(0, 20).map(([label]) => exerciseInfo(label).name).join(' · ');
const size = (entry: Entry) => [entry.blocks.flat().length + '가지 운동', entry.blocks.flat().flatMap(e => e[1]).length + '세트'];
const minutes = ({ start, end }: { start: number; end: number }) => Math.floor((end - start) / 60000) + '분';
const progress = (sets: { done: boolean }[]) => sets.filter(s => s.done).length + '/' + sets.length + '세트';

type RoutineProps = {
  entry: Entry; place?: number; start: (entry: Entry) => void; open: (entry: Entry) => void;
};

/** The workout to start now, with everything in it. */
function NextRoutine({ entry, place, start, free, open }: RoutineProps & { free: () => void }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  return <Card style={{ paddingTop: 12, paddingBottom: 4, gap: 6 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={entry.name + ' 수정'} accessibilityValue={{ text: ['다음 운동', ...size(entry)].join(', ') }}
      onPress={() => open(entry)} style={{ gap: 2, minHeight: 48 }}>
      <View style={[styles.wrap, { rowGap: 0 }]}>
        <Txt variant="smallStrong" tone="accent">다음 운동</Txt>
        <Parts variant="smallStrong" parts={size(entry)} />
      </View>
      <View style={[styles.row, { gap: 8 }]}>
        {place !== undefined && <Txt variant="heading" tone="accent" tabular>{place}</Txt>}
        <Txt variant="heading" style={styles.fill}>{entry.name}</Txt>
        <Icon name="chevron-right" color={colors.textMuted} />
      </View>
    </Pressable>
    <Txt variant="small" tone="muted" style={{ fontSize: Math.min(13, 19 / fontScale), lineHeight: Math.min(18, 26 / fontScale) }}>{names(entry)}</Txt>
    <Button label="시작" accessibilityLabel={entry.name + ' 시작'} icon="play" style={{ minHeight: 56, marginTop: 4 }} onPress={() => start(entry)} />
    <Button kind="ghost" label={programCopy.startFree} onPress={free} />
  </Card>;
}

const RoutineRow = memo(function RoutineRow({ entry, place, past, today, dayStart, start, open }: RoutineProps & {
  past: boolean; today: string; dayStart: number;
}) {
  const { colors } = useTheme();
  const summary = useMemo(() => {
    if (!past) return size(entry);
    const day = dayLabel(dayOf(entry, dayStart), today);
    return [day, minutes(entry), progress(entry.blocks.flat().flatMap(e => e[1].map(s => ({ done: s[3] }))))];
  }, [entry, past, today, dayStart]);
  // Every free workout has the same name, so its first exercises tell it apart.
  const free = past && entry.name === programCopy.free ? names(entry) : '';
  return <Card style={{ paddingHorizontal: 10, paddingVertical: 4 }}>
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={entry.name + (past ? ' 기록 열기' : ' 수정')}
        accessibilityValue={{ text: [...summary, free].filter(Boolean).join(', ') }}
        onPress={() => open(entry)} style={[styles.fill, styles.line, { paddingLeft: 4, paddingVertical: 4 }]}>
        {place !== undefined && <Txt variant="section" tone="muted" tabular style={{ minWidth: 20 }}>{place}</Txt>}
        <View style={[styles.fill, { gap: 1 }]}>
          <Txt variant="bodyStrong">{entry.name}</Txt>
          <Parts parts={summary} />
          {!!free && <Txt variant="small" tone="muted" numberOfLines={1}>{free}</Txt>}
        </View>
      </Pressable>
      {past ? <Icon name="chevron-right" color={colors.textMuted} /> : <Pressable accessibilityRole="button" accessibilityLabel={entry.name + ' 시작'} onPress={() => start(entry)}
        style={({ pressed }) => [styles.action, { borderRadius: 24, backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
        <Icon name="play" />
      </Pressable>}
    </View>
  </Card>;
});
