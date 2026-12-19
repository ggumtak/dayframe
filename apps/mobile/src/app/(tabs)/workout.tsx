import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { Button, Card, Divider, Header, Icon, Loading, Screen, SectionCard, Segmented, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { useScreenContext, useScreenFocused } from '@/features/keyboard';
import { accessWorkouts, onRecordChange, retryWorkouts, workoutSnapshot } from '@/features/sync/storage';
import { Action, Link, Option, SortPanel, styles } from '@/features/workout/Controls';
import { Editor } from '@/features/workout/Editor';
import { archive, type Draft, type Entry, exerciseInfo, nextRoutine, openDraft, uid } from '@/features/workout/model';
import {
  finish, history, liveOf, orderRoutines, otherOrders, restoreEntry, routines, saveEntry, saveLive, type WorkoutBook, workoutPrefix,
} from '@/features/workout/state';
import { prepareAlerts } from '@/lib/alerts';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { useTheme } from '@/theme';

export default function WorkoutTab() {
  const { account } = useSession();
  return account ? <Workout key={account.id} owner={account.id} /> : null;
}

function Workout({ owner }: { owner: string }) {
  const { colors } = useTheme();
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
      if (active) showPast(false);
    }}
    close={async () => {
      if (active) await change(b => saveLive(b, null, active.id));
      open(undefined);
    }} /></Screen>;

  if (sort) return <Screen><SortPanel title="루틴 순서" items={plans} keyOf={e => e.id} describe={e => e.name}
    change={next => { void change(b => orderRoutines(b, next)).catch(error); }} close={() => sorting(false)} /></Screen>;

  const rows = past ? logs.slice(0, count) : plans;
  const next = nextRoutine(plans, logs);
  const exercises = next?.blocks.flat() ?? [];
  const names = (entry: Entry) => entry.blocks.flat().map(([label]) => exerciseInfo(label).name).join(' · ');
  const create = () => open(openDraft(null, false, []));
  return <Screen>
    <Header title="운동" right={<View style={styles.row}>
      <AssistantButton />
      <Action icon="settings" label="설정" run={() => router.push('/settings')} />
    </View>} />
    <ScrollView ref={scroll} contentContainerStyle={styles.pad}>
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
      </Card> : <SectionCard flush header={!past && <View style={[styles.wrap, { paddingHorizontal: 12, justifyContent: 'space-between' }]}>
        <Txt variant="section" accessibilityRole="header">분할 순서</Txt>
        <View style={styles.row}>
          <Link text="+ 새 루틴" label="새 루틴" run={create} />
          {plans.length > 1 && <Action icon="move" label="루틴 순서" run={() => sorting(true)} />}
        </View>
      </View>}>
        {rows.map((entry, i) => {
          const sets = entry.blocks.flat().flatMap(e => e[1]);
          const here = !past && entry === next;
          const editEntry = () => { expand(''); open(openDraft(entry, false, [])); };
          return <View key={entry.id}>
            {!!i && <Divider inset={14} />}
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
                  <Txt variant="small" tone="muted" numberOfLines={1}>{past && sets.filter(s => s[3]).length + '/' + sets.length + '세트 · '}{names(entry)}</Txt>
                </View>
              </Pressable>
              <Action icon="more-horizontal" label={entry.name + ' 메뉴'} run={() => expand(menu === entry.id ? '' : entry.id)} />
              {past ? <Action icon="chevron-right" label="열기" run={editEntry} /> :
                <Pressable accessibilityRole="button" accessibilityLabel={entry.name + (here ? ' 바로 시작' : ' 시작')} onPress={() => start(entry)}
                  style={[styles.action, { borderRadius: 24, backgroundColor: here ? colors.surface : colors.surfaceMuted }]}>
                  <Icon name="play" color={here ? colors.accentText : colors.text} />
                </Pressable>}
            </View>
            {menu === entry.id && <View style={[styles.wrap, { paddingHorizontal: 12, justifyContent: 'flex-end' }]}>
              <Link text="편집" run={editEntry} />
              {!past && <Link text="복제" run={() => {
                expand('');
                void change(b => saveEntry(b, { ...entry, id: uid(), name: entry.name + ' 복사본' })).catch(error);
              }} />}
              <Link text="삭제" danger run={() => remove(entry)} />
            </View>}
          </View>;
        })}
      </SectionCard>}
      {!past && otherOrders(book).map((order, i) =>
        <Option key={i} label={'보관한 순서 · ' + order.map(e => e.name).join(' → ')}
          run={() => { void change(b => orderRoutines(b, order, true)).catch(error); }} />)}
      {past && rows.length < logs.length && <Option label="이전 기록" run={() => more(n => n + 20)} />}
      {!past && <Option label="자유 운동 시작" icon="play" run={() => start(null)} />}
    </ScrollView>
  </Screen>;
}
