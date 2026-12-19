import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, FlatList, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { accountRpc, refreshAccount, useRecovery } from '@/features/sync/assistantSave';
import { restoreRotation, workoutBackupKey, routinesKey, readWorkout } from '../../../../../packages/shared/workout';
import { Button, Card, Header, Icon, Loading, Screen, Segmented, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { useScreenContext, useScreenFocused } from '@/features/keyboard';
import { accessWorkouts, onRecordChange, retryWorkouts, workoutJournal, workoutSnapshot } from '@/features/sync/storage';
import { Action, Link, Option, SortPanel, styles } from '@/features/workout/Controls';
import { Editor } from '@/features/workout/Editor';
import { archive, type Draft, type Entry, exerciseInfo, nextRoutine, openDraft, uid } from '@/features/workout/model';
import { recentSessions } from '@/features/workout/previous';
import {
  createHistorySelector, createWorkoutSelector, type DefaultUndo, finish, liveOf, orderRoutines, otherOrders, restoreEntry, routines,
  saveDefault, saveEntry, saveLive, saveProgress, saveTip, tipsOf, undoDefault, type WorkoutBook, workoutPrefix,
} from '@/features/workout/state';
import { prepareAlerts } from '@/lib/alerts';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { useTheme } from '@/theme';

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
    return <Txt variant="small" tone="muted">새로 편집한 루틴이 있어 이전판으로 덮어쓸 수 없어요.</Txt>;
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
      showToast(pulled ? '운동 루틴을 되돌렸어요.' : '복원했어요. 동기화를 기다리고 있어요.');
    } catch { showToast('동기화 후 루틴을 확인해 주세요.', { tone: 'error' }); }
    finally { setBusy(false); }
  }
  return <>
    <Option label="비서가 바꾸기 전 루틴 복원" run={() => { if (!busy) setConfirm(row.revision); }} />
    <ConfirmSheet visible={confirm === row.revision} title="이전 루틴으로 바꿀까요?"
      message={(names.join(' → ') || '빈 루틴 목록') + '으로 되돌리고 현재 목록을 보관해요.'}
      confirmLabel="복원" confirmKind="primary" icon="rotate-ccw" onClose={() => setConfirm(undefined)} onConfirm={() => void restore()} />
  </>;
});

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
  const journal = useMemo(() => workoutJournal(owner), [owner]);
  const editEntry = useCallback((entry: Entry) => {
    if (!entry.start) return open(openDraft(entry, false, []));
    void journal.readHistory(entry).then(resumed => {
      if (resumed) showToast('작성 중이던 기록을 불러왔어요.');
      open(resumed ?? openDraft(entry, false, []));
    }).catch(error);
  }, [journal]);
  const [past, showPast] = useState(false);
  const [sort, sorting] = useState(false);
  const [menu, expand] = useState('');
  const scroll = useRef<FlatList<Entry>>(null);
  useTabScrollTop('workout', scroll);
  const active = useMemo(() => book && liveOf(book), [book]);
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

  const change = useCallback((fn: (before: WorkoutBook) => WorkoutBook) => {
    return accessWorkouts(owner, fn).then(() => {});
  }, [owner]);
  const start = useCallback((plan: Entry | null) => {
    const now = Date.now();
    const draft = openDraft(plan, true, recentSessions(logs, now, plan?.id), now);
    expand('');
    if (Platform.OS !== 'web') void prepareAlerts().then(granted => {
      if (!granted) showToast('알림 권한이 없어 휴식 종료 알림이 꺼져 있어요.');
    });
    void change(b => saveLive(b, draft, undefined)).catch(error);
  }, [change, logs]);
  const remove = useCallback((entry: Entry) => {
    expand('');
    void change(b => saveEntry(b, null, entry)).then(() => {
      showToast(past ? '운동 기록 삭제' : '루틴 삭제', {
        actionLabel: '실행 취소',
        onAction: () => { void change(b => restoreEntry(b, entry)).catch(error); },
      });
    }).catch(error);
  }, [change, past]);
  if (!book) return <Screen><Header title="운동" />{book === null || failed ? <Card style={styles.stack}>
    <Txt accessibilityRole="alert">운동 기록을 읽을 수 없어 원본을 보호하고 있어요.</Txt>
    <Option label="다시 시도" run={() => { fail(false); retryWorkouts(owner); retry(n => n + 1); }} />
  </Card> : <Loading />}</Screen>;
  const draft = active ?? edit;
  if (draft) return <Screen><Editor key={draft.id} initial={draft} focused={focused} live={!!active} logs={logs} plans={plans}
    tips={tips} persistTip={(name, text, before) => change(b => saveTip(b, name, text, before))}
    journal={journal}
    persist={async (d, preferred) => {
      if (!preferred) return change(b => saveProgress(b, d));
      let undo: DefaultUndo | undefined;
      await change(b => {
        const result = saveDefault(b, d, preferred);
        undo = result.undo;
        return result.book;
      });
      const saved = undo;
      if (saved) showToast(saved.before ? '기본 운동을 저장했어요.' : '루틴이 바뀌어 보관본에 저장했어요.', {
        actionLabel: '실행 취소',
        onAction: () => { void change(b => undoDefault(b, saved)).catch(() =>
          showToast('되돌리지 못했어요. 최신 루틴을 확인해 주세요.', { tone: 'error' })); },
      });
    }}
    commit={async (d, update, end = Date.now()) => {
      await change(b => active ? finish(b, d, update, end) : saveEntry(b, archive(d, !past, end), d.source ?? undefined));
      if (!active && past) await journal.clearHistory(d.id).catch(error);
      open(undefined);
      if (active) showPast(false);
    }}
    close={async () => {
      if (active) await change(b => saveLive(b, null, active.id));
      else if (past) await journal.clearHistory(draft.id);
      open(undefined);
    }} /></Screen>;

  if (sort) return <Screen><SortPanel title="루틴 순서" items={plans} keyOf={e => e.id} describe={e => e.name}
    change={next => { void change(b => orderRoutines(b, next)).catch(error); }} close={() => sorting(false)} /></Screen>;

  const rows = past ? logs : plans;
  const next = nextRoutine(plans, logs);
  const exercises = next?.blocks.flat() ?? [];
  const create = () => open(openDraft(null, false, []));
  return <Screen>
    <Header title="운동" right={<View style={styles.row}>
      <AssistantButton />
      <Action icon="settings" label="설정" run={() => router.push('/settings')} />
    </View>} />
    <FlatList ref={scroll} data={rows} keyExtractor={entryKey} contentContainerStyle={styles.pad}
      ListHeaderComponent={<View style={styles.stack}>
      <Segmented value={past ? 'history' : 'plans'} options={[{ value: 'plans', label: '루틴' }, { value: 'history', label: '운동 기록' }]}
        onChange={v => { showPast(v === 'history'); expand(''); }} />
      {!past && next && <Card style={styles.stack}>
        <View style={styles.wrap}>
          <Txt variant="section" tone="accent">다음 운동</Txt>
          <View style={styles.fill} />
          <Txt variant="smallStrong" tone="muted">{exercises.length}종목 · {exercises.flatMap(e => e[1]).length}세트</Txt>
        </View>
        <Txt variant="title">{next.name}</Txt>
        <Txt tone="muted" numberOfLines={2}>{names(next)}</Txt>
        <Button label="운동 시작" accessibilityLabel={next.name + ' 시작'} icon="play" style={{ marginTop: 6 }} onPress={() => start(next)} />
      </Card>}
      {!rows.length ? <Card style={styles.stack}>
        <Txt tone="muted">{past ? '아직 운동 기록이 없어요.' : '아직 저장한 루틴이 없어요.'}</Txt>
        {!past && <Button icon="plus" label="새 루틴" onPress={create} />}
      </Card> : !past && <View style={[styles.wrap, { paddingHorizontal: 12, justifyContent: 'space-between' }]}>
        <Txt variant="section" accessibilityRole="header">분할 순서</Txt>
        <View style={styles.row}>
          <Link text="+ 새 루틴" label="새 루틴" run={create} />
          {plans.length > 1 && <Action icon="move" label="루틴 순서" run={() => sorting(true)} />}
        </View>
      </View>}
      </View>}
      renderItem={({ item, index }) => <RoutineRow entry={item} i={index} here={!past && item === next}
        expanded={menu === item.id} open={editEntry} {...{ past, start, remove, change, expand }} />}
      ListFooterComponent={<View style={styles.stack}>
      {!past && <RestoreRotation owner={owner} book={book} />}
      {!past && otherOrders(book).map((order, i) =>
        <Option key={i} label={'보관한 순서 · ' + order.map(e => e.name).join(' → ')}
          run={() => { void change(b => orderRoutines(b, order, true)).catch(error); }} />)}
      {!past && <Option label="자유 운동 시작" icon="play" run={() => start(null)} />}
      </View>} />
  </Screen>;
}

const error = () => showToast('저장하지 못했어요. 다시 시도해 주세요.', { tone: 'error' });
const entryKey = (entry: Entry) => entry.id;
const names = (entry: Entry) => entry.blocks.flat().slice(0, 20).map(([label]) => exerciseInfo(label).name).join(' · ');

const RoutineRow = memo(function RoutineRow({ entry, i, past, here, expanded, start, remove, change, expand, open }: {
  entry: Entry; i: number; past: boolean; here: boolean; expanded: boolean;
  start: (entry: Entry) => void; remove: (entry: Entry) => void;
  change: (fn: (book: WorkoutBook) => WorkoutBook) => Promise<void>;
  expand: (id: string) => void; open: (entry: Entry) => void;
}) {
  const { colors } = useTheme();
  const summary = useMemo(() => {
    if (!past) return names(entry);
    const sets = entry.blocks.flat().flatMap(e => e[1]);
    return sets.filter(s => s[3]).length + '/' + sets.length + '세트 · ' + names(entry);
  }, [entry, past]);
  const editEntry = () => { expand(''); open(entry); };
  return <Card style={{ padding: 0, overflow: 'hidden' }}>
    <View style={[styles.row, { paddingHorizontal: 10, paddingVertical: 6 }, here && { backgroundColor: colors.accentSoft }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={entry.name + (past ? ' 기록 열기' : ' 편집')}
        onPress={editEntry} style={[styles.fill, styles.line, { paddingLeft: 4 }]}>
        {!past && <Txt variant="section" tone={here ? 'accent' : 'muted'} tabular style={{ minWidth: 20 }}>{i + 1}</Txt>}
        <View style={[styles.fill, { gap: 3 }]}>
          {past && <Txt variant="small" tone="muted">{new Date(entry.start).toLocaleDateString('ko-KR')} · {Math.floor((entry.end - entry.start) / 60000)}분</Txt>}
          <View style={styles.wrap}>
            <Txt variant="bodyStrong" style={{ flexShrink: 1 }}>{entry.name}</Txt>
            {here && <Txt variant="smallStrong" tone="accent">다음</Txt>}
          </View>
          <Txt variant="small" tone="muted" numberOfLines={1}>{summary}</Txt>
        </View>
      </Pressable>
      <Action icon="more-horizontal" label={entry.name + ' 메뉴'} run={() => expand(expanded ? '' : entry.id)} />
      {past ? <Action icon="chevron-right" label="열기" run={editEntry} /> :
        <Pressable accessibilityRole="button" accessibilityLabel={entry.name + (here ? ' 바로 시작' : ' 시작')} onPress={() => start(entry)}
          style={[styles.action, { borderRadius: 24, backgroundColor: here ? colors.surface : colors.surfaceMuted }]}>
          <Icon name="play" color={here ? colors.accentText : colors.text} />
        </Pressable>}
    </View>
    {expanded && <View style={[styles.wrap, { paddingHorizontal: 12, justifyContent: 'flex-end' }]}>
      <Link text="편집" run={editEntry} />
      {!past && <Link text="복제" run={() => {
        expand('');
        void change(b => saveEntry(b, { ...entry, id: uid(), name: entry.name + ' 복사본' })).catch(error);
      }} />}
      <Link text="삭제" danger run={() => remove(entry)} />
    </View>}
  </Card>;
});
