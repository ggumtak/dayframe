import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { Button, Card, Header, Loading, Screen, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { useScreenContext, useScreenFocused } from '@/features/keyboard';
import { accessWorkouts, onRecordChange, retryWorkouts, workoutSnapshot } from '@/features/sync/storage';
import { Action, Link, Option, SortPanel, styles } from '@/features/workout/Controls';
import { Editor } from '@/features/workout/Editor';
import { archive, type Draft, type Entry, openDraft, uid } from '@/features/workout/model';
import {
  finish, history, liveOf, orderRoutines, otherOrders, restoreEntry, routines, saveEntry, saveLive, type WorkoutBook, workoutPrefix,
} from '@/features/workout/state';
import { prepareAlerts } from '@/lib/alerts';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';

export default function WorkoutTab() {
  const { account } = useSession();
  return account ? <Workout key={account.id} owner={account.id} /> : null;
}

function Workout({ owner }: { owner: string }) {
  const focused = useScreenFocused();
  useScreenContext('workout', focused);
  useAssistantSource(focused, { screen: 'workout' });
  const read = useCallback(() => workoutSnapshot(owner), [owner]);
  const subscribe = useCallback((notify: () => void) => onRecordChange(workoutPrefix(owner), notify), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [edit, open] = useState<Draft>();
  const [past, showPast] = useState(false);
  const [count, more] = useState(20);
  const [sort, sorting] = useState(false);
  const [menu, expand] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);
  useTabScrollTop('workout', scroll);
  const active = book && liveOf(book);
  useEffect(() => {
    if (book !== undefined) return;
    let mounted = true;
    void accessWorkouts(owner).catch(() => { if (mounted) fail(true); });
    return () => { mounted = false; };
  }, [owner, book, attempt]);
  const plans = useMemo(() => book ? routines(book) : [], [book]);
  const logs = useMemo(() => book ? history(book) : [], [book]);

  function change(fn: (before: WorkoutBook) => WorkoutBook) {
    return accessWorkouts(owner, fn).then(() => {});
  }
  const error = () => showToast('저장하지 못했어요. 다시 시도해 주세요.', { tone: 'error' });
  function start(plan: Entry | null) {
    const draft = openDraft(plan, true, logs);
    expand('');
    if (Platform.OS !== 'web') void prepareAlerts().then(granted => {
      if (!granted) showToast('알림 권한이 없어 휴식 종료 알림이 꺼져 있어요.');
    });
    void change(b => saveLive(b, draft, undefined)).catch(error);
  }
  function remove(entry: Entry) {
    expand('');
    void change(b => saveEntry(b, null, entry)).then(() => {
      showToast(past ? '운동 기록 삭제' : '루틴 삭제', {
        actionLabel: '실행 취소',
        onAction: () => { void change(b => restoreEntry(b, entry)).catch(error); },
      });
    }).catch(error);
  }
  if (!book) return <Screen><Header title="운동" />{book === null || failed ? <Card style={styles.stack}>
    <Txt accessibilityRole="alert">운동 기록을 읽을 수 없어 원본을 보호하고 있어요.</Txt>
    <Option label="다시 시도" run={() => { fail(false); retryWorkouts(owner); retry(n => n + 1); }} />
  </Card> : <Loading />}</Screen>;
  const draft = active ?? edit;
  if (draft) return <Screen><Editor key={draft.id} initial={draft} focused={focused} live={!!active} entries={[...logs, ...plans]}
    persist={d => change(b => saveLive(b, d, d.id))}
    commit={async (d, update, end = Date.now()) => {
      await change(b => active ? finish(b, d, update, end) : saveEntry(b, archive(d, !past, end), d.source ?? undefined));
      open(undefined);
      if (active) showPast(true);
    }}
    close={async () => {
      if (active) await change(b => saveLive(b, null, active.id));
      open(undefined);
    }} /></Screen>;

  if (sort) return <Screen><SortPanel title="루틴 순서" items={plans} keyOf={e => e.id} describe={e => e.name}
    change={next => { void change(b => orderRoutines(b, next)).catch(error); }} close={() => sorting(false)} /></Screen>;

  const rows = past ? logs.slice(0, count) : plans;
  return <Screen>
    <Header title="운동" right={<View style={styles.row}>
      <AssistantButton />
      <Action icon="settings" label="설정" run={() => router.push('/settings')} />
    </View>} />
    <ScrollView ref={scroll} contentContainerStyle={styles.pad}>
      <View style={styles.row}>
        <Button style={[styles.fill, { paddingHorizontal: 2 }]} kind={past ? 'ghost' : 'secondary'} label="루틴" onPress={() => { showPast(false); expand(''); }} />
        <Button style={[styles.fill, { paddingHorizontal: 2 }]} kind={!past ? 'ghost' : 'secondary'} accessibilityLabel="운동 기록" label="기록" onPress={() => { showPast(true); expand(''); }} />
      </View>
      {!past && <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
        <Link text="+ 새 루틴" label="새 루틴" run={() => open(openDraft(null, false, []))} />
        {plans.length > 1 && <Link text="순서" label="루틴 순서" run={() => sorting(true)} />}
      </View>}
      {!past && otherOrders(book).map((order, i) =>
        <Option key={i} label={'보관한 순서 · ' + order.map(e => e.name).join(' → ')}
          run={() => { void change(b => orderRoutines(b, order, true)).catch(error); }} />)}
      {!rows.length && <Card><Txt tone="muted">{past ? '아직 운동 기록이 없어요.' : '아직 저장한 루틴이 없어요.'}</Txt></Card>}
      {rows.map(entry => {
        const exercises = entry.blocks.flat();
        const sets = exercises.flatMap(e => e[1]);
        const editEntry = () => { expand(''); open(openDraft(entry, false, [])); };
        return <Card key={entry.id} style={styles.stack}>
          {past && <Txt variant="smallStrong" tone="muted">{new Date(entry.start).toLocaleDateString('ko-KR')} · {Math.floor((entry.end - entry.start) / 60000)}분</Txt>}
          <View style={styles.row}>
            <Txt variant="heading" style={styles.fill}>{entry.name}</Txt>
            <Action icon="more-horizontal" label={entry.name + ' 메뉴'} run={() => expand(menu === entry.id ? '' : entry.id)} />
          </View>
          <Txt tone="muted" numberOfLines={2}>{exercises.map(e => e[0]).join(' · ')}</Txt>
          <View style={[styles.wrap, { justifyContent: 'flex-end' }]}>
            <Txt variant="smallStrong" tone="muted">
              {exercises.length}종목 · {past ? sets.filter(s => s[3]).length + '/' : ''}{sets.length}세트
            </Txt>
            <View style={styles.fill} />
            {past ? <Link text="열기" label={entry.name + ' 기록 열기'} run={editEntry} /> : <>
              <Action icon="edit-2" label={entry.name + ' 편집'} run={editEntry} />
              <Button style={{ paddingHorizontal: 12 }} kind="secondary" icon="play" accessibilityLabel={entry.name + ' 시작'} label="시작" onPress={() => start(entry)} />
            </>}
          </View>
          {menu === entry.id && <View style={styles.wrap}>
            {!past && <Link text="복제" run={() => {
              expand('');
              void change(b => saveEntry(b, { ...entry, id: uid(), name: entry.name + ' 복사본' })).catch(error);
            }} />}
            <Link text="삭제" danger run={() => remove(entry)} />
          </View>}
        </Card>;
      })}
      {past && rows.length < logs.length && <Option label="이전 기록" run={() => more(n => n + 20)} />}
      {!past && <Button label="자유 운동 시작" icon="play" kind={plans.length ? 'secondary' : 'primary'} onPress={() => start(null)} />}
    </ScrollView>
  </Screen>;
}
