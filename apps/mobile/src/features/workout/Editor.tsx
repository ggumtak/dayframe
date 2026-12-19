import { memo, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Keyboard, Pressable, FlatList, StyleSheet, useWindowDimensions, View, type ViewInstance } from 'react-native';

import { CheckMark } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, Icon, Row, Txt } from '@/components/ui';
import { CARD_INSET, radius, useTheme } from '@/theme';

import { Action, Input, Link, Note, Option, Panel, revealInput, SortPanel, styles } from './Controls';
import { Live } from './Live';
import {
  changeBlocks, clean, clocks, common, current, type Draft, type Entry, type Exercise, exerciseInfo, type Lift,
  lift, mark, previous, regroup, replaceExercise, sequence, uid, weight,
} from './model';

type Mode = 'main' | 'sort' | 'exercise' | 'members' | 'sets' | 'group' | 'add' | 'swap' | 'rest' | 'removeSet' | 'finish';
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
  const [expanded, expand] = useState(() => {
    const exercises = initial.blocks.flat();
    if (!live) return new Set(exercises.length <= 3 ? exercises.map(byId) : []);
    const active = current(initial);
    return new Set(active ? [active.exercise.id] : []);
  });
  const [remove, ask] = useState<{ title: string; run: () => void }>();
  const [error, report] = useState(false);
  const [busy, lock] = useState(false);
  const { height, width, fontScale } = useWindowDimensions();
  const [line, measure] = useState(20);
  const large = width / Math.max(fontScale, line / 20) < 306;
  const [stale, setStale] = useState(false);
  const [keyboard, showKeyboard] = useState(false);
  const compact = keyboard || height < 560;
  const serial = useRef(0);
  const appendFrame = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    serial.current++;
    if (appendFrame.current !== undefined) cancelAnimationFrame(appendFrame.current);
  }, []);
  const scroll = useRef<FlatList<Exercise[]>>(null);
  const activeRow = useRef<ViewInstance>(null);
  const offset = useRef(0);
  const reveal = () => revealInput(scroll.current?.getNativeScrollRef() ?? null);
  const { colors } = useTheme();
  const past = !live && !!initial.start;
  const order = useMemo(() => mode === 'finish' ? sequence(d.blocks) : [], [d.blocks, mode]);
  const spot = useMemo(() => live ? current(d) : undefined, [live, d]);
  const activeIndex = spot ? d.blocks.indexOf(spot.group) : -1;
  const exercise = d.blocks.flat().find(e => e.id === target);
  const group = exercise && d.blocks.find(g => g.includes(exercise));

  // Follow the active set when it changes. Manual scrolling and folding are
  // left alone between checks, including while the user edits a later card.
  const activeId = live ? spot?.set.id : undefined;
  useEffect(() => {
    if (mode === 'main' && offset.current) scroll.current?.scrollToOffset({ offset: offset.current, animated: false });
  }, [mode]);
  useEffect(() => {
    if (!activeId || mode !== 'main') return;
    const frame = requestAnimationFrame(() => {
      const list = scroll.current?.getNativeScrollRef(), row = activeRow.current;
      if (!row && activeIndex >= 0) scroll.current?.scrollToIndex({ index: activeIndex, animated: false });
      if (!list || !row) return;
      list.measureInWindow((_x, top, _w, height) => row.measureInWindow((_left, y, _width, h) => {
        if (row !== activeRow.current || list !== scroll.current?.getNativeScrollRef()) return;
        if (y < top || y + h > top + height) {
          list.scrollTo({ y: Math.max(0, offset.current + y - top - (height - h) / 2), animated: false });
        }
      }));
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId, activeIndex, mode, compact, large]);

  function toggle(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expand(next);
  }
  function go(next: Mode = 'main', id?: string) {
    Keyboard.dismiss();
    if (id) select(id);
    if (next === 'finish') setStale(clocks(d).stale);
    modeTo(next);
  }
  function edit(next: Draft) {
    if (busy) return;
    setDraft(next);
    if (!live) return;
    const nextSpot = current(next);
    if (nextSpot?.set.id !== activeId) expand(new Set(nextSpot ? [nextSpot.exercise.id] : []));
    const n = ++serial.current;
    void persist(next).then(() => { if (n === serial.current) report(false); })
      .catch(() => { if (n === serial.current) report(true); });
  }
  function blocks(next: Exercise[][]) { edit(changeBlocks(d, next)); }
  function replace(ex: Exercise) { blocks(replaceExercise(d.blocks, ex)); }
  function changeSet(ex: Exercise, set: Lift) {
    // A value edit preserves every ID, rest timer and selection.
    const next = { ...ex, sets: ex.sets.map(s => s.id === set.id ? set : s) };
    edit({ ...d, blocks: replaceExercise(d.blocks, next) });
  }
  function check(id: string) {
    edit(mark(d, id));
    Keyboard.dismiss();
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
    const show = Keyboard.addListener('keyboardDidShow', () => showKeyboard(true));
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
    if (mode === 'swap' && exercise) {
      const prior = live ? previous(entries.filter(r => r.start), name) : [];
      replace({ ...exercise, name: name.trim(), sets: exercise.sets.map((s, i) => ({
        ...s, last: prior[i]?.[3] ? { kg: prior[i][0], reps: prior[i][1] } : null,
      })) });
    } else {
      const last = live ? previous(entries.filter(r => r.start), name)[0] : undefined;
      const ex = { id: uid(), name: name.trim(), sets: [{ ...lift(undefined, last), done: past }] };
      blocks([...d.blocks, [ex]]);
      expand(ids => new Set(ids).add(ex.id));
    }
    go();
    if (d.blocks.length && mode === 'add') {
      if (appendFrame.current !== undefined) cancelAnimationFrame(appendFrame.current);
      appendFrame.current = requestAnimationFrame(() => scroll.current?.scrollToEnd());
    }
  }

  // Stable dispatch to the last committed render. A memoized sibling must
  // never write an old copy of the draft over a more recent set edit.
  const actions = useRef<EditorActions>(null!);
  useLayoutEffect(() => {
    const find = (id: string) => d.blocks.find(g => g.some(e => e.id === id))?.find(e => e.id === id);
    actions.current = {
      toggle, reveal, check, addSet,
      menu: id => go('exercise', id),
      choose: selected => edit({ ...d, selected }),
      note: (id, note) => {
        const ex = find(id);
        if (ex) replace({ ...ex, note });
      },
      value: (id, setId, patch) => {
        const ex = find(id);
        const set = ex?.sets.find(s => s.id === setId);
        if (ex && set) changeSet(ex, { ...set, ...patch });
      },
    };
  });

  const valid = !!d.name.trim() && !!d.blocks.length;
  function panel() {
    if (mode === 'sort') return <SortPanel title="운동 순서" items={d.blocks} keyOf={g => g[0].id} change={blocks}
      describe={g => (g.length > 1 ? '슈퍼세트 · ' : '') + g.map(e => e.name).join(' + ')} close={() => go()} />;
    if (mode === 'members' && group) return <SortPanel title="슈퍼세트 순서" items={group} keyOf={byId}
      describe={e => e.name} change={next => blocks(d.blocks.map(g => g === group ? next : g))} close={() => go()} />;
    if (mode === 'sets' && exercise) return <SortPanel title="세트 순서" items={exercise.sets} keyOf={byId}
      describe={(s, i) => (i + 1) + '세트 · ' + summary(s) + ' · ' + s.seconds + '초' + (s.done ? ' · 완료' : '')}
      change={sets => replace({ ...exercise, sets })} close={() => go()} />;
    if (mode === 'add' || mode === 'swap') {
      const used = new Set(d.blocks.flat().map(e => e.name));
      for (const entry of entries) for (const g of entry.blocks) for (const [name] of g) used.add(exerciseInfo(name).name);
      for (const name of common) used.add(name);
      return <Panel title={mode === 'add' ? '운동 추가' : '운동 교체'} close={() => go()}>
        <Input auto label="운동 이름" value={query} change={typeName} />
        <Button disabled={!query.trim()} label={mode === 'add' ? '추가' : '교체'} onPress={() => add(query)} />
        {[...used].filter(n => query === exercise?.name || clean(n).includes(clean(query))).slice(0, 18).map(n =>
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
    if (mode === 'exercise' && group && exercise) {
      const times = exercise.sets.map(s => s.seconds);
      const min = times.reduce((a, b) => Math.min(a, b)), max = times.reduce((a, b) => Math.max(a, b));
      const rest = min === max ? duration(min) : duration(min) + ' ~ ' + duration(max);
      return <Panel title={exercise.name} close={() => go()}>
        <View>
          <Row icon="repeat" label="교체" onPress={() => { typeName(exercise.name); go('swap'); }} />
          <Row icon="clock" label="휴식" detail={rest} detailBelow={large || rest.length > 11} onPress={() => go('rest')} />
          {exercise.sets.length > 1 && <>
            <Row icon="move" label="세트 순서" onPress={() => go('sets')} />
            <Row icon="minus-circle" label="세트 삭제" tone="danger" onPress={() => go('removeSet')} />
          </>}
          <Row icon="trash-2" label="운동 삭제" tone="danger" onPress={() => ask({
            title: exercise.name + ' 운동을 삭제할까요?', run: () => {
              blocks(d.blocks.map(g => g.filter(e => e !== exercise)).filter(g => g.length)); go();
            },
          })} />
          {(d.blocks.length > 1 || group.length > 1) && <Divider />}
          {d.blocks.length > 1 && <Row icon="link" label={group.length > 1 ? '슈퍼세트에 추가' : '슈퍼세트로 묶기'} onPress={() => go('group')} />}
          {group.length > 1 && <>
            <Row icon="move" label="슈퍼세트 순서" onPress={() => go('members')} />
            <Row icon="minus" label="이 운동만 분리" onPress={() => { blocks(regroup(d.blocks, exercise.id)); go(); }} />
            {group.length > 2 && <Row icon="layers" label="슈퍼세트 해제" onPress={() => {
              blocks(d.blocks.flatMap(g => g === group ? g.map(e => [e]) : [g])); go();
            }} />}
          </>}
        </View>
      </Panel>;
    }
    if (mode === 'rest' && exercise) return <RestPanel exercise={exercise} large={large}
      apply={sets => { replace({ ...exercise, sets }); go(); }} close={() => go('exercise')} />;
    if (mode === 'removeSet' && exercise) return <Panel title="세트 삭제" close={() => go('exercise')}>
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={summary(s)} detailBelow={large}
        onPress={() => ask({ title: (i + 1) + '세트를 삭제할까요?', run: () => {
          replace({ ...exercise, sets: exercise.sets.filter(row => row !== s) }); go();
        } })} />)}
    </Panel>;

    const addExercise = () => { typeName(''); go('add'); };
    const tools = <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
      {live && large ? <Action icon="plus" label="운동 추가" run={addExercise} />
        : <Link text="+ 운동 추가" label="운동 추가" run={addExercise} />}
      {live && d.blocks.length > 1 && <Action icon="move" label="운동 순서" run={() => go('sort')} />}
      {live && spot && <Link text="마치기" run={() => go('finish')} />}
    </View>;
    return <>
      <Txt accessible={false} aria-hidden onLayout={e => measure(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', opacity: 0, lineHeight: 20 }}>가</Txt>
      {!live && <Header title={past ? '기록' : '루틴'}
        left={<Action label="취소" icon="x" run={cancel} />}
        right={<View style={styles.row}>
          {d.blocks.length > 1 && <Action icon="move" label="운동 순서" run={() => go('sort')} />}
          <Button style={{ paddingHorizontal: 12 }} label="저장" disabled={!valid || busy} onPress={() => save(false, d.source?.end)} />
        </View>} />}
      <FlatList ref={scroll} data={d.blocks} keyExtractor={group => group[0].id}
        onScrollToIndexFailed={({ index, averageItemLength }) =>
          scroll.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })} onLayout={reveal} onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.pad}
        ListHeaderComponent={live ? tools : <Input label={past ? '운동 이름' : '루틴 이름'} value={d.name} change={name => edit({ ...d, name })} />}
        renderItem={({ item: g }) => <Card style={{ paddingHorizontal: 10, paddingVertical: 4 }}>
          {g.length > 1 && <View accessibilityLabel="슈퍼세트" style={{ position: 'absolute', left: 2, top: 14,
            bottom: 14, width: 3, borderRadius: radius.pill, backgroundColor: colors.accent }} />}
          {g.map((ex, j) => <ExerciseRow key={ex.id} ex={ex} j={j} open={expanded.has(ex.id)}
            activeId={spot?.exercise.id === ex.id ? activeId : undefined} {...{ live, past, large, actions, activeRow }} />)}
        </Card>} />
      <View style={{ paddingHorizontal: CARD_INSET, paddingVertical: 6, gap: 6, backgroundColor: colors.surface }}>
        {!live ? tools : <>
          {spot?.set.last && !compact && <Txt variant="small" tone="muted" tabular>
            지난번　{weight(spot.set.last.kg)} · {spot.set.last.reps || '–'}회
          </Txt>}
          <View style={styles.row}>
            {d.undo && <Action icon="rotate-ccw" label="완료 취소" run={() => check(d.undo!.id)} />}
            {spot ? <Button label="세트 완료" icon="check" style={[styles.fill, { minHeight: 54, paddingHorizontal: 4 }]} onPress={() => check(spot.set.id)} />
              : <Button label="마치기" kind={valid ? 'primary' : 'secondary'} style={styles.fill} onPress={() => go('finish')} />}
          </View>
        </>}
      </View>
    </>;
  }

  return <ScreenKeyboardAvoid>
    {live && <Live draft={d} focused={focused} compact={compact} change={rest => edit({ ...d, rest })} />}
    {error && <Link danger text="저장 실패 · 다시 시도" run={() => live ? edit(d) : save(false, d.source?.end)} />}
    <View style={styles.fill} pointerEvents={busy ? 'none' : 'auto'}>{panel()}</View>
    <ConfirmSheet visible={!!remove} title={remove?.title ?? ''} onConfirm={() => remove?.run()} onClose={() => ask(undefined)} />
  </ScreenKeyboardAvoid>;
}

type EditorActions = {
  toggle(id: string): void; menu(id: string): void; choose(id: string): void;
  note(id: string, text: string): void; reveal(): void; check(id: string): void; addSet(ex: Exercise): void;
  value(id: string, setId: string, patch: Partial<Pick<Lift, 'kg' | 'reps' | 'done'>>): void;
};
type RowProps = {
  live: boolean; past: boolean; large: boolean;
  actions: RefObject<EditorActions>; activeRow: RefObject<ViewInstance | null>;
};

const ExerciseRow = memo(function ExerciseRow({ ex, j, open, activeId, live, past, large, actions, activeRow }:
  RowProps & { ex: Exercise; j: number; open: boolean; activeId?: string }) {
  const { colors } = useTheme();
  return <View key={ex.id}>
    {j > 0 && <Divider />}
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={ex.name + (open ? ' 접기' : ' 펼치기')} onPress={() => actions.current.toggle(ex.id)}
        style={[styles.line, styles.fill, { paddingVertical: 9, gap: 10 }]}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} color={colors.textMuted} />
        <View style={styles.fill}>
          <Txt variant="bodyStrong">{ex.name}</Txt>
          {!open && <View style={styles.row}>
            <Txt variant="small" tone="muted">{ex.sets.length} 세트</Txt>
            {!!ex.note && <Txt variant="small" tone="muted" numberOfLines={1} style={styles.fill}>· {ex.note}</Txt>}
          </View>}
        </View>
      </Pressable>
      <Action icon="more-vertical" label={ex.name + ' 메뉴'} run={() => actions.current.menu(ex.id)} />
    </View>
    {open && <View style={{ paddingBottom: 8 }}>
      {live ? !!ex.note && <Txt tone="muted" style={{ marginLeft: 30, marginBottom: 10 }}>{ex.note}</Txt> :
        <Note name={ex.name} value={ex.note ?? ''} change={note => actions.current.note(ex.id, note)} focus={() => actions.current.reveal()} />}
      {ex.sets.map((s, k) => <SetRow key={s.id} s={s} k={k} name={ex.name} id={ex.id}
        here={s.id === activeId} {...{ live, past, large, actions, activeRow }} />)}
      <Button kind="secondary" icon="plus" label="세트 추가" accessibilityLabel={ex.name + ' 세트 추가'}
        style={{ marginTop: 6, borderRadius: radius.lg }} onPress={() => actions.current.addSet(ex)} />
    </View>}
  </View>;
});

const SetRow = memo(function SetRow({ id, name, k, s, here, live, past, large, actions, activeRow }:
  RowProps & { id: string; name: string; k: number; s: Lift; here: boolean }) {
  const { colors } = useTheme();
  const label = name + ' ' + (k + 1) + '세트';
  const choose = () => { if (live && !s.done && !here) actions.current.choose(s.id); };
  const focus = () => { choose(); actions.current.reveal(); };
  return <View key={s.id} ref={here ? activeRow : undefined} collapsable={false}
    style={[styles.row, { paddingVertical: large ? 10 : 4 },
      large && k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
    <Pressable disabled={!live || s.done} accessibilityRole={live ? 'button' : undefined}
      accessibilityLabel={label + (live && !s.done ? ' 선택' : '')} onPress={choose}
      style={[styles.action, { minWidth: live ? 44 : 30 }]}>
      {here && <View style={{ position: 'absolute', left: 1, width: 7, height: 7, borderRadius: radius.pill, backgroundColor: colors.accent }} />}
      <Txt variant="bodyStrong" tone={here ? 'accent' : 'muted'}>{k + 1}</Txt>
    </Pressable>
    <View style={[styles.fill, large ? styles.stack : styles.row]}>
      <View style={[styles.row, !large && styles.fill]}>
        <View style={styles.fill}><Input label={label + ' 무게 kg'} numeric="kg" value={s.kg} focus={focus}
          change={kg => actions.current.value(id, s.id, { kg })} /></View>
        <Txt variant="smallStrong" tone="muted" style={large && { width: 34 }}>KG</Txt>
      </View>
      <View style={[styles.row, !large && styles.fill]}>
        <View style={styles.fill}><Input label={label + ' 횟수'} numeric="int" value={s.reps} focus={focus}
          change={reps => actions.current.value(id, s.id, { reps })} /></View>
        <Txt variant="smallStrong" tone="muted" style={large && { width: 34 }}>회</Txt>
      </View>
    </View>
    {(live || past) && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: s.done }}
      accessibilityLabel={label + ' 완료'} style={styles.action}
      onPress={() => live ? actions.current.check(s.id) : actions.current.value(id, s.id, { done: !s.done })}>
      <CheckMark checked={s.done} size={26} />
    </Pressable>}
  </View>;
});

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (!minutes) return seconds + '초';
  return minutes + '분' + (seconds % 60 ? ' ' + seconds % 60 + '초' : '');
}

function RestPanel({ exercise, large, apply, close }: {
  exercise: Exercise; large: boolean; apply: (sets: Lift[]) => void; close: () => void;
}) {
  const [index, select] = useState<number>();
  const [seconds, type] = useState(String(exercise.sets[0].seconds));
  const all = index === undefined;
  return <Panel key={index ?? 'all'} title="휴식" close={close}>
    <Txt variant="bodyStrong">{all ? '전체 세트' : index + 1 + '세트'} (초)</Txt>
    <Input label="휴식 초" numeric="int" value={seconds} change={v => { if (+v <= 86400) type(v); }} />
    <Button label={all ? '모두 적용' : '적용'} disabled={!seconds}
      onPress={() => apply(exercise.sets.map((s, i) => all || i === index ? { ...s, seconds: +seconds } : s))} />
    {exercise.sets.length > 1 && <View>
      <Divider />
      {!all && <Row label="전체 세트" onPress={() => select(undefined)} />}
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={duration(s.seconds)} detailBelow={large}
        radioChecked={index === i} onPress={() => { select(i); type(String(s.seconds)); }} />)}
    </View>}
  </Panel>;
}
