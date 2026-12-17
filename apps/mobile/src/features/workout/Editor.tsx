import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, ScrollView, type ScrollViewInstance, useWindowDimensions, View } from 'react-native';

import { CheckMark } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, Txt } from '@/components/ui';
import { CARD_INSET, radius, useTheme } from '@/theme';

import { Action, Input, LiftFields, Link, Option, Panel, SortPanel, styles } from './Controls';
import { Live } from './Live';
import {
  changeBlocks, clean, clocks, common, current, type Draft, type Entry, type Exercise, type Lift,
  lift, mark, previous, regroup, replaceExercise, sequence, uid, weight,
} from './model';

type Mode = 'main' | 'sort' | 'exercise' | 'members' | 'sets' | 'group' | 'add' | 'rename' | 'set' | 'finish';
export type Commit = (d: Draft, update: boolean, end?: number) => Promise<void>;
const byId = (v: { id: string }) => v.id;
const summary = (s: Lift) => weight(s.kg) + ' · ' + (s.reps || '–') + '회';

export function Editor({ initial, live, focused, entries, persist, commit, close }: {
  initial: Draft; live: boolean; focused: boolean; entries: Entry[];
  persist: (d: Draft) => Promise<void>; commit: Commit; close: () => Promise<void>;
}) {
  const [d, setDraft] = useState(initial);
  const [mode, modeTo] = useState<Mode>('main');
  const [target, select] = useState('');
  const [query, typeName] = useState('');
  const [seconds, typeSeconds] = useState('');
  const [remove, ask] = useState<{ title: string; run: () => void }>();
  const [error, report] = useState(false);
  const [busy, lock] = useState(false);
  const { height } = useWindowDimensions();
  const [stale, setStale] = useState(false);
  const [keyboard, showKeyboard] = useState(false);
  const compact = keyboard || (Platform.OS === 'web' && height < 560);
  const serial = useRef(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const top = () => scroll.current?.scrollTo({ y: 0, animated: false });
  const { colors } = useTheme();
  const past = !live && !!initial.start;
  const order = sequence(d.blocks);
  const spot = current(d);
  const picked = order.find(s => s.set.id === target);
  const exercise = picked?.exercise ?? d.blocks.flat().find(e => e.id === target);
  const group = exercise && d.blocks.find(g => g.includes(exercise));

  function go(next: Mode = 'main', id?: string) {
    Keyboard.dismiss();
    if (id) select(id);
    if (next === 'finish') setStale(clocks(d).stale);
    modeTo(next);
    top();
  }
  function edit(next: Draft) {
    if (busy) return;
    setDraft(next);
    if (!live) return;
    const n = ++serial.current;
    void persist(next).then(() => { if (n === serial.current) report(false); })
      .catch(() => { if (n === serial.current) report(true); });
  }
  function blocks(next: Exercise[][]) { edit(changeBlocks(d, next)); }
  function replace(ex: Exercise) { blocks(replaceExercise(d.blocks, ex)); }
  function changeSet(ex: Exercise, set: Lift, all = false) {
    replace({ ...ex, sets: ex.sets.map(s => s.id === set.id ? set : all ? { ...s, seconds: set.seconds } : s) });
  }
  function setPanel(set: Lift) {
    typeSeconds(String(set.seconds));
    go('set', set.id);
  }
  function check(id: string) {
    edit(mark(d, id));
    Keyboard.dismiss();
    top();
  }
  function save(update = false, end?: number) {
    if (busy) return;
    lock(true);
    void commit(d, update, end).catch(() => { lock(false); report(true); });
  }
  function cancel() {
    if (busy) return;
    lock(true);
    void close().catch(() => { lock(false); report(true); });
  }
  useEffect(() => {
    if (!focused) return;
    const show = Keyboard.addListener('keyboardDidShow', () => { showKeyboard(true); top(); });
    const hide = Keyboard.addListener('keyboardDidHide', () => showKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, [focused]);
  useEffect(() => {
    if (!focused) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mode !== 'main') modeTo('main');
      else if (!live) void close();
      else return false;
      return true;
    });
    return () => back.remove();
  }, [focused, mode, live, close]);

  function addSet(ex: Exercise) {
    const last = live ? previous(entries.filter(r => r.start), ex.name)[ex.sets.length] : undefined;
    const set = lift(ex.sets[ex.sets.length - 1], last);
    replace({ ...ex, sets: [...ex.sets, { ...set, done: past }] });
  }
  function add(name: string) {
    if (!name.trim()) return;
    if (mode === 'rename' && exercise) replace({ ...exercise, name: name.trim() });
    else {
      const last = live ? previous(entries.filter(r => r.start), name)[0] : undefined;
      const ex = { id: uid(), name: name.trim(), sets: [{ ...lift(undefined, last), done: past }] };
      blocks([...d.blocks, [ex]]);
    }
    go();
    if (d.blocks.length && mode === 'add') requestAnimationFrame(() => scroll.current?.scrollToEnd());
  }

  const valid = !!d.name.trim() && !!order.length;
  function panel() {
    if (mode === 'sort') return <SortPanel title="운동 순서" items={d.blocks} keyOf={g => g[0].id} change={blocks}
      describe={g => (g.length > 1 ? '슈퍼세트 · ' : '') + g.map(e => e.name).join(' + ')} close={() => go()} />;
    if (mode === 'members' && group) return <SortPanel title="슈퍼세트 순서" items={group} keyOf={byId}
      describe={e => e.name} change={next => blocks(d.blocks.map(g => g === group ? next : g))} close={() => go()} />;
    if (mode === 'sets' && exercise) return <SortPanel title="세트 순서" items={exercise.sets} keyOf={byId}
      describe={(s, i) => (i + 1) + '세트 · ' + summary(s) + ' · ' + s.seconds + '초' + (s.done ? ' · 완료' : '')}
      change={sets => replace({ ...exercise, sets })} close={() => go()} />;
    if (mode === 'add' || mode === 'rename') {
      const used = new Set(d.blocks.flat().map(e => e.name));
      for (const entry of entries) for (const g of entry.blocks) for (const [name] of g) used.add(name);
      for (const name of common) used.add(name);
      return <Panel title={mode === 'add' ? '운동 추가' : '이름 수정'} close={() => go()}>
        <Input auto label="운동 이름" value={query} change={typeName} />
        <Button disabled={!query.trim()} label={mode === 'add' ? '추가' : '수정'} onPress={() => add(query)} />
        {[...used].filter(n => clean(n).includes(clean(query))).slice(0, 18).map(n =>
          <Pressable key={n} accessibilityLabel={n} accessibilityRole="button" style={styles.line} onPress={() => add(n)}><Txt>{n}</Txt></Pressable>)}
      </Panel>;
    }
    if (mode === 'finish') {
      return <Panel title="운동 마치기" close={() => go()}>
        <Txt tone="muted">{order.filter(s => s.set.done).length}/{order.length}세트 완료</Txt>
        {stale && order.some(s => s.set.done) && <Option label="마지막 세트로 마침" run={() => save(false, d.lastAction)} />}
        <Button label="기록만 저장" disabled={!valid || busy} onPress={() => save()} />
        {d.source && valid && <Option label="루틴에도 반영" run={() => save(true)} />}
        <Link text="운동 버리기" danger run={() => ask({ title: '진행 중인 운동을 버릴까요?', run: cancel })} />
      </Panel>;
    }
    if (mode === 'group' && group && exercise) return <Panel title="슈퍼세트로 묶기" close={() => go()}>
      {d.blocks.filter(g => g !== group).flatMap(g => group.length === 1 ? [g] : g.map(e => [e])).map(g =>
        <Option key={g[0].id} label={g.map(e => e.name).join(' + ')} run={() => {
          blocks(group.length === 1 ? regroup(d.blocks, exercise.id, g[0].id)
            : regroup(d.blocks, g[0].id, exercise.id));
          go();
        }} />)}
    </Panel>;
    if (mode === 'exercise' && group && exercise) return <Panel title={exercise.name} close={() => go()}>
      <Option label="이름 수정" run={() => { typeName(exercise.name); go('rename'); }} />
      {exercise.sets.length > 1 && <Option label="세트 순서" run={() => go('sets')} />}
      {d.blocks.length > 1 && <Option label={group.length > 1 ? '슈퍼세트에 추가' : '슈퍼세트로 묶기'} run={() => go('group')} />}
      {group.length > 1 && <>
        <Option label="슈퍼세트 순서" run={() => go('members')} />
        <Option label="이 운동만 분리" run={() => { blocks(regroup(d.blocks, exercise.id)); go(); }} />
        <Option label="슈퍼세트 해제" run={() => { blocks(d.blocks.flatMap(g => g === group ? g.map(e => [e]) : [g])); go(); }} />
      </>}
      <Link danger text="운동 삭제" run={() => ask({ title: exercise.name + ' 운동을 삭제할까요?', run: () => {
        blocks(d.blocks.map(g => g.filter(e => e !== exercise)).filter(g => g.length)); go();
      } })} />
    </Panel>;
    if (mode === 'set' && picked) {
      const { exercise: ex, set, round } = picked;
      return <Panel title={ex.name + ' · ' + (round + 1) + '세트'} close={() => go()}>
        <LiftFields set={set} edit={s => changeSet(ex, s)} />
        <Txt variant="smallStrong" tone="muted">휴식 (초)</Txt>
        <Input label="휴식 초" numeric="int" value={seconds} change={v => {
          if (+v <= 86400) { typeSeconds(v); changeSet(ex, { ...set, seconds: +v }); }
        }} />
        {ex.sets.length > 1 && <Option label="모든 세트에 휴식 적용" run={() => { changeSet(ex, set, true); go(); }} />}
        <Button label="완료" onPress={() => go()} />
        {ex.sets.length > 1 && <Link danger text="세트 삭제" run={() => ask({ title: (round + 1) + '세트를 삭제할까요?',
          run: () => { replace({ ...ex, sets: ex.sets.filter(s => s !== set) }); go(); } })} />}
      </Panel>;
    }

    return <>
      {!live && <Header title={past ? '기록' : '루틴'}
        left={<Action label="취소" icon="x" run={cancel} />}
        right={<View style={styles.row}>
          {d.blocks.length > 1 && <Action icon="move" label="운동 순서" run={() => go('sort')} />}
          <Button style={{ paddingHorizontal: 12 }} label="저장" disabled={!valid || busy} onPress={() => save(false, d.source?.end)} />
        </View>} />}
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.pad}>
        {live ? spot && <Card style={styles.stack}>
          <LiftFields key={spot.set.id} set={spot.set} edit={s => changeSet(spot.exercise, s)} focus={top} />
          <View style={styles.row}>
            <Button label="세트 완료" icon="check" style={styles.fill} onPress={() => check(spot.set.id)} />
            {d.undo && <Action icon="rotate-ccw" label="완료 취소" run={() => check(d.undo!.id)} />}
          </View>
        </Card> : <Input label={past ? '운동 이름' : '루틴 이름'} value={d.name} change={name => edit({ ...d, name })} />}
        {live && !spot && d.undo && <Option icon="rotate-ccw" label="완료 취소" run={() => check(d.undo!.id)} />}
        {d.blocks.map((g, i) => <Card key={g[0].id} style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          {g.length > 1 && <View style={styles.line}>
            <Txt variant="bodyStrong" tone="accent" style={styles.fill}>슈퍼세트 · {g.length}종목</Txt>
            <Action icon="move" label={'슈퍼세트 ' + (i + 1) + ' 순서'} run={() => go('members', g[0].id)} />
          </View>}
          {g.map((ex, j) => <View key={ex.id}>
            {j > 0 && <Divider />}
            <View style={styles.line}>
              <Txt variant="bodyStrong" style={styles.fill}>{g.length > 1 ? (j + 1) + '. ' : ''}{ex.name}</Txt>
              <Action icon="more-horizontal" label={ex.name + ' 메뉴'} run={() => go('exercise', ex.id)} />
            </View>
            {ex.sets.map((s, k) => {
              const here = live && spot?.set.id === s.id;
              const label = ex.name + ' ' + (k + 1) + '세트';
              return <View key={s.id} style={[styles.row, { borderRadius: radius.md }, here && { backgroundColor: colors.accentSoft }]}>
                <Pressable accessibilityRole="button" accessibilityLabel={label + (live && !s.done ? ' 선택' : ' 수정')}
                  onPress={() => {
                    if (!live || s.done) return setPanel(s);
                    edit({ ...d, selected: s.id }); top();
                  }} style={[styles.line, styles.fill, { paddingLeft: 6 }]}>
                  <Txt variant="bodyStrong" tone={here ? 'accent' : 'muted'}>{k + 1}</Txt>
                  <Txt style={styles.fill} tone={s.done && live ? 'muted' : 'default'} tabular>{summary(s)}</Txt>
                </Pressable>
                <Pressable accessibilityLabel={label + ' 휴식'} accessibilityRole="button" onPress={() => setPanel(s)} style={styles.action}>
                  <Txt tone="muted" variant="smallStrong">{s.seconds}초</Txt>
                </Pressable>
                {(live || past) && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: s.done }}
                  accessibilityLabel={label + ' 완료'} style={styles.action}
                  onPress={() => live ? check(s.id) : changeSet(ex, { ...s, done: !s.done })}>
                  <CheckMark checked={s.done} size={26} />
                </Pressable>}
              </View>;
            })}
            <Link text="+ 세트 추가" label={ex.name + ' 세트 추가'} run={() => addSet(ex)} />
          </View>)}
        </Card>)}
      </ScrollView>
      {!compact && <View style={[styles.wrap, { justifyContent: 'space-between', paddingHorizontal: CARD_INSET, backgroundColor: colors.surface }]}>
        <Link text="+ 운동 추가" label="운동 추가" run={() => { typeName(''); go('add'); }} />
        {live && d.blocks.length > 1 && <Action icon="move" label="운동 순서" run={() => go('sort')} />}
        {live && <Button label="마치기" kind={spot || !valid ? 'secondary' : 'primary'} onPress={() => go('finish')} />}
      </View>}
    </>;
  }

  return <ScreenKeyboardAvoid>
    {live && <Live draft={d} focused={focused} compact={compact} change={rest => edit({ ...d, rest })} />}
    {error && <Link danger text="저장 실패 · 다시 시도" run={() => live ? edit(d) : save(false, d.source?.end)} />}
    <View style={styles.fill} pointerEvents={busy ? 'none' : 'auto'}>{panel()}</View>
    <ConfirmSheet visible={!!remove} title={remove?.title ?? ''} onConfirm={() => remove?.run()} onClose={() => ask(undefined)} />
  </ScreenKeyboardAvoid>;
}
