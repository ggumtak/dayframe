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
import { Action, Link, Option, Parts, SortPanel, styles, Tile } from '@/features/workout/Controls';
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
import { deviceTimeZone, formatDate, logicalDateForInstant, type PlainDate, Temporal } from '@/lib/dates';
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
  const [edit, open] = useState<Draft>();
  const [record, selectLog] = useState<SessionLog>();
  const [all, showAll] = useState(false);
  const journal = useMemo(() => workoutJournal(owner), [owner]);
  const editEntry = useCallback((entry: Entry, session?: SessionLog) => {
    selectLog(session);
    if (!entry.start) return open(openDraft(entry, false, []));
    void journal.readHistory(entry).then(resumed => {
      if (resumed) showToast('작성 중이던 기록을 불러왔어요.', { why: 'unseen' });
      open(resumed ?? openDraft(entry, false, []));
    }).catch(error);
  }, [journal]);
  const dayStart = usePersonalPrefs().dayStartHour;
  const today = useLogicalTodayKey(dayStart);
  const [past, showPast] = useState(false);
  const [sort, sorting] = useState(false);
  const [menu, expand] = useState('');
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
  const start = (plan: Entry | null) => { expand(''); programs.regular(plan); };
  const remove = useCallback((entry: Entry) => {
    expand('');
    void change(b => saveEntry(b, null, entry)).then(() => {
      showToast(past ? '운동 기록을 삭제했어요.' : '루틴을 삭제했어요.', {
        actionLabel: '실행 취소',
        onAction: () => { void change(b => restoreEntry(b, entry)).catch(error); },
      });
    }).catch(error);
  }, [change, past]);
  const create = () => { selectLog(undefined); open(openDraft(null, false, [])); };
  useAddShortcut(book && !pending && !active && !edit && !sort && showRoutines ? create : undefined);
  if (!book) return <Screen><Header title="운동" />{book === null || failed ? <Card style={styles.stack}>
    <Txt accessibilityRole="alert">운동 기록을 불러오지 못했어요. 원본은 그대로 두고 있어요.</Txt>
    <Option label="다시 시도" run={() => { fail(false); retryWorkouts(owner); retry(n => n + 1); }} />
  </Card> : <Loading />}</Screen>;
  if (pending) return <Screen><Header title={programCopy.workout} /><Loading /></Screen>;
  const draft = active ?? edit;
  if (draft) return <Screen>
    <WorkoutEditor key={draft.id} {...{ owner, draft, focused, plans, tips, logs, programs }}
      record={active ? undefined : record} live={!!active} close={() => {
        open(undefined);
        selectLog(undefined);
        if (active) { showPast(false); showAll(false); }
        else if (from === 'search') safeBack();
      }} />
    {/* The tab bar fills this for the other screens. */}
    {running && <View style={{ height: insets.bottom, backgroundColor: colors.surface }} />}
    {programs.sheets()}
  </Screen>;

  if (sort) return <Screen><SortPanel title="루틴 순서" items={plans} keyOf={e => e.id} describe={e => e.name}
    change={order => { void change(b => orderRoutines(b, order(routines(b)))).catch(error); }} close={() => sorting(false)} /></Screen>;

  return <Screen>
    <Header title="운동" left={from === 'search' ? <BackToRecords /> : undefined} right={<View style={styles.row}>
      <AssistantButton />
      <Action icon="settings" label="설정" run={() => router.push('/settings')} />
    </View>} />
    <FlatList ref={scroll} data={rows} keyExtractor={entryKey} contentContainerStyle={[styles.pad, { gap: space.sm }]}
      ListHeaderComponent={<View style={styles.stack}>
      <Segmented value={past ? 'history' : 'plans'} options={[{ value: 'plans', label: programCopy.workout }, { value: 'history', label: programCopy.history }]}
        onChange={v => { showPast(v === 'history'); expand(''); }} />
      {(view.protected || programs.failure || programs.detached) && <Card style={styles.stack}>
        <Txt accessibilityRole="alert" tone="muted">{programs.detached ? programCopy.recovery : programCopy.protected}</Txt>
        {programs.detached ? <Link text={programCopy.recover} run={programs.recover} /> :
          <Link text={programCopy.retry} run={programs.retryRead} />}
      </Card>}
      {view.conflicts && <Txt tone="muted">{programCopy.conflicts}</Txt>}
      {hero && <ProgramHome current={hero} choose={() => programs.show({ days: hero })} skip={programs.skip}
        begin={() => programs.begin(hero)} />}
      {!past && !hero && next && <NextRoutine entry={next} place={plans.length > 1 ? place.get(next.id) : undefined}
        expanded={menu === next.id} open={editEntry} {...{ start, remove, change, expand }} />}
      {!past && <View style={styles.wrap}>
        <Tile icon="play" text="자유 운동" label="자유 운동 시작" run={() => start(null)} />
        {!programs.failure && <>
          <Tile icon="calendar" text={programCopy.program} label={programCopy.switcher} run={() => { showAll(false); programs.show('library'); }} />
          <Tile icon="award" text={programCopy.best} label={programCopy.maximum} run={() => programs.show('max')} />
        </>}
      </View>}
      {hero && <RoutineToggle open={all} toggle={() => showAll(!all)} />}
      {hero && !all && hero.day && <View style={[styles.line, { paddingHorizontal: 12 }]}>
        <Txt variant="section" accessibilityRole="header" style={styles.fill}>{hero.done ? programCopy.nextDay : programCopy.today}</Txt>
        {hero.day.items.some(item => item.type === 'exercise') &&
          <Txt variant="smallStrong" tone="muted">{programCopy.four}</Txt>}
      </View>}
      {(past ? !rows.length : showRoutines && !plans.length) ? <Card style={styles.stack}>
        <Txt tone="muted">{past ? '아직 운동 기록이 없어요.' : '아직 저장한 루틴이 없어요.'}</Txt>
        {!past && <Button icon="plus" label="새 루틴" onPress={create} />}
      </Card> : showRoutines && <View style={[styles.wrap, { paddingHorizontal: 12, justifyContent: 'space-between' }]}>
        <Txt variant="section" accessibilityRole="header">루틴 순서</Txt>
        <View style={[styles.wrap, { flexShrink: 1 }]}>
          <Link text="+ 새 루틴" label="새 루틴" run={create} />
          {plans.length > 1 && <Link text="순서 바꾸기" label="루틴 순서 바꾸기" run={() => sorting(true)} />}
        </View>
      </View>}
      </View>}
      renderItem={({ item }) => {
        if ('type' in item) return <PlanRow item={item} open={programs.openWeeks} />;
        if ('date' in item) return <ProgramLog log={item} today={today} open={editEntry} />;
        return <RoutineRow entry={item} place={place.get(item.id)}
          expanded={menu === item.id} open={editEntry} {...{ past, today, dayStart, start, remove, change, expand }} />;
      }}
      ListFooterComponent={<View style={styles.stack}>
      {showRoutines && <MissingRoutineDrafts owner={owner} plans={plans} programs={view.readable} focused={focused} open={editEntry} />}
      {showRoutines && <RestoreRotation owner={owner} book={book} />}
      {showRoutines && otherOrders(book).map((order, i) =>
        <Option key={i} label={'보관한 순서 · ' + order.map(e => e.name).join(' → ')}
          run={() => { void change(b => orderRoutines(b, order, true)).catch(error); }} />)}
      </View>} />
    {programs.sheets()}
  </Screen>;
}

const error = () => showToast('저장하지 못했어요. 다시 시도해 주세요.', { tone: 'error' });
const entryKey = (entry: WorkoutItem) => ('date' in entry ? 'program/' : 'type' in entry ? 'plan/' : '') + entry.id;
/** The day a workout belongs to, as the rest of the app names it: 어제, 12월 18일 (금). */
const dayLabel = (day: string | PlainDate, today: string) => formatDate(Temporal.PlainDate.from(day), Temporal.PlainDate.from(today));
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
  entry: Entry; place?: number; expanded: boolean;
  start: (entry: Entry) => void; remove: (entry: Entry) => void;
  change: (fn: (book: WorkoutBook) => WorkoutBook) => Promise<void>;
  expand: (id: string) => void; open: (entry: Entry) => void;
};

function RoutineLinks({ entry, past, remove, change, expand, open }: Pick<RoutineProps, 'entry' | 'remove' | 'change' | 'expand' | 'open'> & { past?: boolean }) {
  return <View style={[styles.wrap, { justifyContent: 'flex-end' }]}>
    <Link text="수정" run={() => { expand(''); open(entry); }} />
    {!past && <Link text="복제" run={() => {
      expand('');
      void change(b => saveEntry(b, { ...entry, id: uid(), name: entry.name + ' 복사본' })).catch(error);
    }} />}
    <Link text="삭제" danger run={() => remove(entry)} />
  </View>;
}

/** The workout to start now, with everything in it. */
function NextRoutine({ entry, place, expanded, start, ...row }: RoutineProps) {
  const { fontScale } = useWindowDimensions();
  return <Card style={{ paddingVertical: 12, gap: 6 }}>
    <View style={[styles.row, { alignItems: 'flex-start', marginRight: -8 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={entry.name + ' 수정'} accessibilityValue={{ text: ['다음 운동', ...size(entry)].join(', ') }}
        onPress={() => { row.expand(''); row.open(entry); }} style={[styles.fill, { gap: 2, minHeight: 48 }]}>
        <View style={[styles.wrap, { rowGap: 0 }]}>
          <Txt variant="smallStrong" tone="accent">다음 운동</Txt>
          <Parts variant="smallStrong" parts={size(entry)} />
        </View>
        <View style={[styles.row, { gap: 8 }]}>
          {place !== undefined && <Txt variant="heading" tone="accent" tabular>{place}</Txt>}
          <Txt variant="heading" style={styles.fill}>{entry.name}</Txt>
        </View>
      </Pressable>
      <Action icon="more-horizontal" label={entry.name + ' 메뉴'} run={() => row.expand(expanded ? '' : entry.id)} />
    </View>
    {expanded && <RoutineLinks entry={entry} {...row} />}
    <Txt variant="small" tone="muted" style={{ fontSize: Math.min(13, 19 / fontScale), lineHeight: Math.min(18, 26 / fontScale) }}>{names(entry)}</Txt>
    <Button label="시작" accessibilityLabel={entry.name + ' 시작'} icon="play" style={{ minHeight: 56, marginTop: 4 }} onPress={() => start(entry)} />
  </Card>;
}

const RoutineRow = memo(function RoutineRow({ entry, place, past, today, dayStart, expanded, start, ...row }: RoutineProps & {
  past: boolean; today: string; dayStart: number;
}) {
  const { colors } = useTheme();
  const summary = useMemo(() => {
    if (!past) return size(entry);
    const day = dayLabel(logicalDateForInstant(new Date(entry.start).toISOString(), deviceTimeZone(), dayStart)!, today);
    return [day, minutes(entry), progress(entry.blocks.flat().flatMap(e => e[1].map(s => ({ done: s[3] }))))];
  }, [entry, past, today, dayStart]);
  // Every free workout has the same name, so its first exercises tell it apart.
  const free = past && entry.name === programCopy.free ? names(entry) : '';
  return <Card style={{ paddingHorizontal: 10, paddingVertical: 4 }}>
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={entry.name + (past ? ' 기록 열기' : ' 수정')}
        accessibilityValue={{ text: [...summary, free].filter(Boolean).join(', ') }}
        onPress={() => { row.expand(''); row.open(entry); }} style={[styles.fill, styles.line, { paddingLeft: 4, paddingVertical: 4 }]}>
        {place !== undefined && <Txt variant="section" tone="muted" tabular style={{ minWidth: 20 }}>{place}</Txt>}
        <View style={[styles.fill, { gap: 1 }]}>
          <Txt variant="bodyStrong">{entry.name}</Txt>
          <Parts parts={summary} />
          {!!free && <Txt variant="small" tone="muted" numberOfLines={1}>{free}</Txt>}
        </View>
      </Pressable>
      <Action icon="more-horizontal" label={entry.name + ' 메뉴'} run={() => row.expand(expanded ? '' : entry.id)} />
      {!past && <Pressable accessibilityRole="button" accessibilityLabel={entry.name + ' 시작'} onPress={() => start(entry)}
        style={({ pressed }) => [styles.action, { borderRadius: 24, backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
        <Icon name="play" />
      </Pressable>}
    </View>
    {expanded && <RoutineLinks {...{ entry, past }} {...row} />}
  </Card>;
});
