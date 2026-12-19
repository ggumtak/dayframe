import { router } from 'expo-router';
import { memo, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Keyboard, Pressable, FlatList, StyleSheet, useWindowDimensions, View, type ViewInstance } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, Icon, IconButton, Row, SelectBox, Txt } from '@/components/ui';
import { showToast } from '@/lib/toast';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

import { Action, Input, Link, Note, Option, Panel, revealInput, SortPanel, styles } from './Controls';
import { AlternativeChips, AlternativesPicker, type Picker } from './AlternativesPicker';
import { changeDefault, parseAlternatives, perform, promote, sourceSlot, validAlternative, writeAlternatives } from './alternatives';
import { Live } from './Live';
import { NumberInput, NumberPad, PadContext, useNumberPad } from './NumberPad';
import { type Field, nextField, type Target } from './keypad';
import { addedSet, applyRestToAll, type AutoFields, carry, type Following, reuseValues, type SetEdit } from './carry';
import {
  type BulkUndo, changeBlocks, clean, clocks, common, completeRemaining, current, type Draft, type Entry, type Exercise,
  exerciseInfo, type Lift, lift, mark, regroup, replaceExercise, setCounts, uid, undoRemaining, type Values, weight,
} from './model';
import { previousByExercise, previousSet, type PreviousSet, recentSessions } from './previous';

type Mode = 'main' | 'sort' | 'exercise' | 'members' | 'sets' | 'group' | 'add' | 'swap' | 'rest' | 'removeSet' | 'finish';
export type Commit = (d: Draft, update: boolean, end?: number) => Promise<void>;
const byId = (v: { id: string }) => v.id;
const summary = (s: Lift) => weight(s.kg) + ' · ' + (s.reps || '–') + '회';

export function Editor({ initial, live, focused, logs, plans, persist, commit, close }: {
  initial: Draft; live: boolean; focused: boolean; logs: Entry[]; plans: Entry[];
  persist: (d: Draft, preferred?: Entry) => Promise<void>; commit: Commit; close: () => Promise<void>;
}) {
  const [{ draft: d, following, counts }, setDraft] = useState(() => ({
    draft: initial, following: new Map<string, Following>(), counts: setCounts(live ? initial.blocks : []),
  }));
  const [mode, modeTo] = useState<Mode>('main');
  const [picker, pick] = useState<Picker>();
  const [target, select] = useState('');
  const [query, typeName] = useState('');
  const [expanded, expand] = useState(() => {
    const exercises = initial.blocks.flat();
    if (!live) return new Set(exercises.length <= 3 ? exercises.map(byId) : []);
    const active = current(initial);
    return new Set(active ? [active.exercise.id] : []);
  });
  const [remove, ask] = useState<{ title: string; run: () => void }>();
  const [confirmAll, askAll] = useState(false);
  const [bulk, setBulk] = useState<BulkUndo>();
  const [error, report] = useState(false);
  const [busy, lock] = useState(false);
  const { height, width, fontScale } = useWindowDimensions();
  const [line, measure] = useState(20);
  const scale = Math.max(fontScale, line / 20);
  const large = width / scale < 306;
  const { target: pad, open: showPad, controls } = useNumberPad();
  const hidePad = useCallback(() => { showPad(undefined); Keyboard.dismiss(); }, [showPad]);
  useEffect(() => { if (!focused && pad) showPad(undefined); }, [focused, pad, showPad]);
  const [stale, setStale] = useState(false);
  const [keyboard, showKeyboard] = useState(false);
  const compact = !!pad || keyboard || height < 560;
  const serial = useRef(0);
  const appendFrame = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    serial.current++;
    if (appendFrame.current !== undefined) cancelAnimationFrame(appendFrame.current);
  }, []);
  const scroll = useRef<FlatList<Exercise[]>>(null);
  const activeRow = useRef<ViewInstance>(null);
  const offset = useRef(0);
  const reveal = () => { if (!pad) revealInput(scroll.current?.getNativeScrollRef() ?? null); };
  const { colors } = useTheme();
  const past = !live && !!initial.start;
  const [before] = useState(() => initial.start || Date.now());
  const routineId = initial.source?.id;
  const previous = useMemo(() => previousByExercise(past ? [] : recentSessions(logs, before, routineId)),
    [past, logs, before, routineId]);
  const spot = useMemo(() => live ? current(d) : undefined, [live, d]);
  const exercise = mode !== 'main' && target ? d.blocks.flat().find(e => e.id === target) : undefined;
  const group = exercise && d.blocks.find(g => g.includes(exercise));

  // Follow the active set when it changes. Manual scrolling and folding are
  // left alone between checks, including while the user edits a later card.
  const activeId = live ? spot?.set.id : undefined;
  const padId = pad?.field !== 'seconds' ? pad?.id : undefined;
  const padExercise = padId && padId !== activeId
    ? d.blocks.find(g => g.some(e => e.sets.some(s => s.id === padId)))?.find(e => e.sets.some(s => s.id === padId))
    : spot?.exercise;
  const activeIndex = padId ? d.blocks.findIndex(g => !!padExercise && g.includes(padExercise)) :
    spot ? d.blocks.indexOf(spot.group) : -1;
  const followId = padId ?? activeId;
  useEffect(() => {
    if (mode === 'main' && offset.current) scroll.current?.scrollToOffset({ offset: offset.current, animated: false });
  }, [mode]);
  useEffect(() => {
    if (!followId || mode !== 'main') return;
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
  }, [followId, activeIndex, mode, compact, large, pad?.field, height, width]);

  function toggle(id: string) {
    if (pad) hidePad();
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expand(next);
  }
  function go(next: Mode = 'main', id?: string) {
    hidePad();
    if (id) select(id);
    if (next === 'finish') setStale(clocks(d).stale);
    modeTo(next);
  }
  function edit(next: Draft, nextFollowing = following, valueOnly = false, preferred?: Entry) {
    if (busy) return;
    const recount = live && !valueOnly && next.blocks !== d.blocks;
    setDraft({ draft: next, following: nextFollowing, counts: recount ? setCounts(next.blocks) : counts });
    if (!live) return;
    if (!valueOnly) {
      const nextSpot = current(next);
      if (nextSpot && nextSpot.set.id !== activeId) expand(new Set([nextSpot.exercise.id]));
    }
    const n = ++serial.current;
    void persist({ ...next, source: initial.source }, preferred).then(() => { if (n === serial.current) report(false); })
      .catch(() => {
        if (preferred) showToast('기본 운동을 저장하지 못했어요.', { tone: 'error' });
        if (n === serial.current) report(true);
      });
  }
  function applyChoice(name: string, save: boolean) {
    pick(undefined);
    if (!picker || busy) return;
    const ex = d.blocks.find(g => g.some(e => e.id === picker.id))?.find(e => e.id === picker.id);
    if (!ex || ex.name !== picker.current) return;
    if (!live) {
      replace({ ...ex, ...promote(ex, name) });
      return;
    }
    const source = initial.source;
    if (picker.sourceLabel !== sourceSlot(source, ex.id)?.[0]) {
      showToast('기본 운동이 바뀌었어요. 다시 선택해 주세요.');
      return;
    }
    // Older sessions with ambiguous labels have no safe routine target.
    // Rotate their local choices so a single alternative still swaps back.
    const local = !picker.sourceLabel && validAlternative(ex.name) ? { ...ex, note: promote(ex, name).note } : ex;
    const next = perform(d, local, name, previous);
    edit(next, following, true, save && source ? changeDefault(source, ex.id, name) : undefined);
  }
  function blocks(next: Exercise[][]) {
    if (bulk) setBulk(undefined);
    edit(changeBlocks(d, next));
  }
  function replace(ex: Exercise) { blocks(replaceExercise(d.blocks, ex)); }
  function updateSets(ex: Exercise, result: { sets: Lift[]; following?: Following }) {
    // Value edits and appends preserve IDs, the rest timer and selection.
    const auto = result.following;
    const next = auto && auto !== following.get(ex.id) ? new Map(following).set(ex.id, auto) : following;
    edit({ ...d, blocks: replaceExercise(d.blocks, { ...ex, sets: result.sets }) }, next, ex.sets.length === result.sets.length);
  }
  function check(id: string) {
    setBulk(undefined);
    edit(mark(d, id));
    hidePad();
  }
  function completeAll() {
    const result = completeRemaining(d);
    if (!result) return;
    setBulk(result.before);
    edit(result.next);
  }
  function undoAll() {
    if (!bulk) return;
    edit(undoRemaining(d, bulk));
    setBulk(undefined);
  }
  function nextInput() {
    const next = pad && nextField(d.blocks, pad, past);
    if (!next) return hidePad();
    if (next.id !== pad?.id) {
      if (live) edit({ ...d, selected: next.id });
      else {
        const ex = d.blocks.flat().find(e => e.sets.some(s => s.id === next.id));
        if (ex) expand(ids => new Set(ids).add(ex.id));
      }
    }
    showPad(next);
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
      if (pad) hidePad();
      else if (mode !== 'main') modeTo('main');
      else if (!live) void close();
      else return false;
      return true;
    });
    return () => back.remove();
  }, [focused, mode, live, close, pad, hidePad]);

  function addSet(ex: Exercise) {
    const last = live ? previousSet(previous(ex.name), ex.sets.length) : undefined;
    const set = { ...lift(ex.sets[ex.sets.length - 1], last), done: past };
    updateSets(ex, { sets: [...ex.sets, set], following: past ? undefined : addedSet(following.get(ex.id), set) });
  }
  function add(name: string) {
    if (!name.trim()) return;
    if (mode === 'swap' && exercise) {
      if (live) edit(perform(d, exercise, name.trim(), previous), following, true);
      else replace({ ...exercise, name: name.trim() });
    } else {
      const last = live ? previousSet(previous(name), 0) : undefined;
      const ex = { id: uid(), name: name.trim(), sets: [{ ...lift(undefined, last), done: past }] };
      edit(changeBlocks(d, [...d.blocks, [ex]]), past ? following :
        new Map(following).set(ex.id, addedSet(undefined, ex.sets[0])));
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
  const advance = useCallback(() => actions.current.nextInput(), []);
  useLayoutEffect(() => {
    const find = (id: string) => d.blocks.find(g => g.some(e => e.id === id))?.find(e => e.id === id);
    actions.current = {
      toggle, reveal, check, addSet, nextInput,
      pick: picker => { hidePad(); pick(picker); },
      menu: id => go('exercise', id),
      choose: selected => edit({ ...d, selected }),
      note: (id, text, names) => {
        const ex = find(id);
        if (ex) replace({ ...ex, note: writeAlternatives(ex.name, text, names) });
      },
      reuse: (id, setId, values) => {
        const ex = find(id);
        if (ex && !past) updateSets(ex, reuseValues(ex.sets, following.get(id), setId, values));
      },
      value: (id, setId, change) => {
        const ex = find(id);
        if (!ex) return;
        if (past) {
          const patch = 'done' in change ? change : { [change.field]: change.value };
          updateSets(ex, { sets: ex.sets.map(s => s.id === setId ? { ...s, ...patch } : s) });
        } else if (!('done' in change)) {
          updateSets(ex, carry(ex.sets, following.get(id), setId, change));
        }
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
      for (const list of [logs, plans]) for (const entry of list) {
        for (const g of entry.blocks) for (const [name] of g) used.add(exerciseInfo(name).name);
      }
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
        <Txt tone="muted">{counts.done}/{counts.count}세트 완료</Txt>
        {stale && counts.done > 0 && <Option label="마지막 세트로 마침" run={() => save(false, d.lastAction)} />}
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
      const times = exercise.sets.length ? exercise.sets.map(s => s.seconds) : [0];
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
    if (mode === 'rest' && exercise) return <RestPanel exercise={exercise} large={large} past={past} active={pad?.field === 'seconds'}
      hide={hidePad}
      apply={(seconds, id) => {
        const auto = following.get(exercise.id);
        const { sets } = exercise;
        if (past) updateSets(exercise, { sets: sets.map(s => !id || s.id === id ? { ...s, seconds } : s) });
        else updateSets(exercise, id ? carry(sets, auto, id, { field: 'seconds', value: seconds })
          : applyRestToAll(sets, auto, seconds));
        go();
      }} close={() => go('exercise')} />;
    if (mode === 'removeSet' && exercise) return <Panel title="세트 삭제" close={() => go('exercise')}>
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={summary(s)} detailBelow={large}
        onPress={() => ask({ title: (i + 1) + '세트를 삭제할까요?', run: () => {
          replace({ ...exercise, sets: exercise.sets.filter(row => row !== s) }); go();
        } })} />)}
    </Panel>;

    const addExercise = () => { typeName(''); go('add'); };
    const tools = <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
      <Link text="+ 운동 추가" label="운동 추가" run={addExercise} />
      {live && d.blocks.length > 1 && <Action icon="move" label="운동 순서" run={() => go('sort')} />}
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
        ListHeaderComponent={live ? undefined : <Input label={past ? '운동 이름' : '루틴 이름'} value={d.name} change={name => edit({ ...d, name })} />}
        ListFooterComponent={live && d.blocks.length ? tools : undefined}
        renderItem={({ item }) => <ExerciseCard group={item} source={live ? initial.source : null}
          activeExercise={spot?.exercise.id} padExercise={pad && padExercise?.id}
          {...{ activeId, expanded, following, previous, pad, live, past, large, actions, activeRow }} />} />
      {!pad && <View key={scale} style={{ paddingHorizontal: CARD_INSET, paddingVertical: space.sm, backgroundColor: colors.surface,
        borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
        {!live ? tools : !d.blocks.length ? <Button label="운동 추가" icon="plus" onPress={addExercise} /> :
          <View style={[styles.row, { gap: space.sm }]}>
            {bulk ? <Action icon="rotate-ccw" label="모두 완료 취소" run={undoAll} /> :
              d.undo && <Action icon="rotate-ccw" label="완료 취소" run={() => check(d.undo!.id)} />}
            {spot && <Pressable accessibilityRole="button" accessibilityLabel="모두" onPress={() => askAll(true)}
              style={({ pressed }) => [styles.action, { width: 56, height: 54, borderRadius: radius.lg,
                backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
              <Icon name="check-circle" color={colors.textMuted} size={18} />
              <Txt variant="smallStrong" numberOfLines={1} style={{ fontSize: Math.min(13, 18 / scale), lineHeight: Math.min(19, 23 / scale) }}>모두</Txt>
            </Pressable>}
            <Pressable accessibilityRole="button" accessibilityLabel={spot ? '다음 세트 기록' : '마치기'}
              onPress={() => spot ? check(spot.set.id) : go('finish')}
              style={({ pressed }) => [styles.fill, styles.action, { backgroundColor: colors.accent, minHeight: 54,
                borderRadius: radius.lg, opacity: pressed ? 0.85 : 1 }]}>
              <Txt variant="bodyStrong" numberOfLines={1} adjustsFontSizeToFit style={{ color: colors.onAccent,
                fontSize: Math.min(17, 21 / scale), lineHeight: Math.min(24, 28 / scale) }}>
                {spot ? '다음 세트 기록' : '마치기'}
              </Txt>
            </Pressable>
          </View>}
      </View>}
    </>;
  }

  return <PadContext.Provider value={controls}><ScreenKeyboardAvoid>
    {live && <Live draft={d} focused={focused} compact={compact || mode !== 'main'} change={rest => edit({ ...d, rest })}
      spot={spot} progress={counts.count ? counts.done / counts.count : 0}
      finish={() => go('finish')} back={() => {
        if (pad) hidePad();
        else if (mode !== 'main') go();
        else if (router.canGoBack()) router.back();
        else router.navigate('/');
      }} />}
    {error && <Link danger text="저장 실패 · 다시 시도" run={() => live ? edit(d) : save(false, d.source?.end)} />}
    <View style={styles.fill} pointerEvents={busy ? 'none' : 'auto'}>{panel()}</View>
    {pad && <NumberPad field={pad.field} scale={scale} next={advance} hide={hidePad} />}
    <AlternativesPicker picker={picker} live={live} close={() => pick(undefined)} apply={applyChoice} />
    <ConfirmSheet visible={confirmAll} title={(spot?.exercise.name ?? '') + ' 남은 세트를 모두 완료할까요?'}
      confirmLabel="모두 완료" confirmKind="primary" icon="check-circle" onConfirm={completeAll} onClose={() => askAll(false)} />
    <ConfirmSheet visible={!!remove} title={remove?.title ?? ''} onConfirm={() => remove?.run()} onClose={() => ask(undefined)} />
  </ScreenKeyboardAvoid></PadContext.Provider>;
}

type EditorActions = {
  nextInput(): void;
  toggle(id: string): void; menu(id: string): void; choose(id: string): void;
  pick(picker: Picker): void;
  note(id: string, text: string, names: string[]): void; reveal(): void; check(id: string): void; addSet(ex: Exercise): void;
  value(id: string, setId: string, change: SetEdit | { done: boolean }): void;
  reuse(id: string, setId: string, values: Values): void;
};
type RowProps = {
  live: boolean; past: boolean; large: boolean;
  actions: RefObject<EditorActions>; activeRow: RefObject<ViewInstance | null>;
};

const ExerciseCard = memo(function ExerciseCard({ group, source, expanded, following, previous, pad, padExercise,
  activeExercise, activeId, ...row }: RowProps & {
  group: Exercise[]; source: Entry | null; expanded: Set<string>; following: Map<string, Following>;
  previous: ReturnType<typeof previousByExercise>; pad?: Target; padExercise?: string; activeExercise?: string; activeId?: string;
}) {
  const { colors } = useTheme();
  return <Card style={{ paddingHorizontal: 10, paddingVertical: 4 }}>
    {group.length > 1 && <View style={[styles.row, { marginTop: space.sm, paddingHorizontal: space.xs }]}>
      <Icon name="link" size={15} color={colors.accentText} />
      <Txt tone="accent" variant="smallStrong">슈퍼세트</Txt>
    </View>}
    {group.map((ex, j) => <ExerciseRow key={ex.id} ex={ex} j={j} open={expanded.has(ex.id)}
      sourceLabel={sourceSlot(source, ex.id)?.[0]} following={following.get(ex.id)} previous={previous}
      pad={padExercise === ex.id ? pad : undefined} activeId={activeExercise === ex.id ? activeId : undefined} {...row} />)}
  </Card>;
});

const ExerciseRow = memo(function ExerciseRow({ ex, sourceLabel, j, open, activeId, following, previous, pad, live, past, large, actions, activeRow }:
  RowProps & { ex: Exercise; sourceLabel?: string; j: number; open: boolean; activeId?: string; following?: Following;
    previous: ReturnType<typeof previousByExercise>; pad?: Target }) {
  const { colors } = useTheme();
  const last = useMemo(() => previous(ex.name), [previous, ex.name]);
  const { original, text, names } = useMemo(() => {
    const info = sourceLabel ? exerciseInfo(sourceLabel) : { name: ex.name, note: ex.note };
    return { original: info.name, ...parseAlternatives(info.name, info.note) };
  }, [sourceLabel, ex.name, ex.note]);
  return <View key={ex.id}>
    {j > 0 && <Divider />}
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={ex.name + (open ? ' 접기' : ' 펼치기')} onPress={() => actions.current.toggle(ex.id)}
        style={[styles.line, styles.fill, { paddingVertical: 9, gap: 10 }]}>
        <View style={styles.fill}>
          <Txt key={String(large)} variant={live && !large ? 'heading' : 'bodyStrong'} numberOfLines={open ? 3 : 1}>{ex.name}</Txt>
          {live && <Txt variant="smallStrong" tone="muted" tabular style={{ marginTop: 2 }}>
            {ex.sets.reduce((count, s) => count + Number(s.done), 0)}/{ex.sets.length} 완료
          </Txt>}
          {!open && <View style={styles.row}>
            {!live && <Txt variant="small" tone="muted">{ex.sets.length} 세트</Txt>}
            {!!text && <Txt variant="small" tone="muted" numberOfLines={1} style={styles.fill}>{live ? '' : '· '}{text}</Txt>}
          </View>}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
      </Pressable>
      {!past && !!names.length && <IconButton name="repeat" size={19} color={colors.accentText} style={styles.action}
        label={ex.name + ' 대체 운동 선택'}
        onPress={() => actions.current.pick({ id: ex.id, current: ex.name, original, names, sourceLabel })} />}
      <Action icon="more-vertical" label={ex.name + ' 메뉴'} run={() => actions.current.menu(ex.id)} />
    </View>
    {open && <View style={{ paddingBottom: 8 }}>
      {live ? !!text && <Txt variant="small" tone="muted" style={{ marginBottom: space.sm }}>{text}</Txt> :
        <Note name={ex.name} value={text} change={value => actions.current.note(ex.id, value, names)} focus={() => actions.current.reveal()} />}
      {!live && !past && <AlternativeChips name={ex.name} names={names} focus={() => actions.current.reveal()}
        change={values => actions.current.note(ex.id, text, values)} />}
      {ex.sets.map((s, k) => <SetRow key={s.id} s={s} k={k} name={ex.name} id={ex.id}
        auto={s.done ? undefined : following?.get(s.id)} last={previousSet(last, k)} field={pad?.id === s.id ? pad.field : undefined}
        here={s.id === activeId} {...{ live, past, large, actions, activeRow }} />)}
      <Button kind={live ? 'ghost' : 'secondary'} icon="plus" label="세트 추가" accessibilityLabel={ex.name + ' 세트 추가'}
        style={{ marginTop: 6, borderRadius: radius.lg }} onPress={() => actions.current.addSet(ex)} />
    </View>}
  </View>;
});

const SetRow = memo(function SetRow({ id, name, k, s, auto, last, field, here, live, past, large, actions, activeRow }:
  RowProps & { id: string; name: string; k: number; s: Lift; here: boolean; auto?: AutoFields; last?: PreviousSet; field?: Field }) {
  const { colors } = useTheme();
  const label = name + ' ' + (k + 1) + '세트';
  const choose = () => { if (live && !s.done && !here) actions.current.choose(s.id); };
  const value = last && weight(last[0]) + ' × ' + (last[1] || '–') + '회';
  const chip = live && here;
  const hint = last && (chip ? '최근 사용 ' : '지난번 ') + value;
  const input = (kind: 'kg' | 'reps') => <View style={[styles.row, !large && styles.fill]}>
    <View style={styles.fill}>
      <NumberInput id={s.id} field={kind} live={live} label={label + (kind === 'kg' ? ' 무게 kg' : ' 횟수')}
        value={s[kind]} focus={choose} active={field === kind} muted={auto?.[kind]} readOnly={!past && s.done}
        change={text => actions.current.value(id, s.id, { field: kind, value: text })} />
    </View>
    <Txt variant="metaStrong" tone="muted" style={large && { width: 38 }}>{kind === 'kg' ? 'KG' : '회'}</Txt>
  </View>;
  return <View ref={(live ? here : !!field) ? activeRow : undefined} collapsable={false}
    style={live ? { paddingVertical: space.sm, paddingLeft: space.xs, paddingRight: space.sm,
      marginVertical: space.xs, borderRadius: radius.lg, backgroundColor: here ? colors.accentSoft : colors.surfaceMuted } :
      { paddingVertical: space.xs }}>
    {here && <View style={{ position: 'absolute', left: 0, top: large ? 54 : 15, width: 3, height: 32,
      borderRadius: radius.pill, backgroundColor: colors.accent }} />}
    <View style={[styles.row, { gap: 0 }]}>
      {(live || past) && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: s.done }}
        accessibilityLabel={label + ' 완료'} style={styles.action}
        onPress={() => live ? actions.current.check(s.id) : actions.current.value(id, s.id, { done: !s.done })}>
        <SelectBox selected={s.done} size={24} />
      </Pressable>}
      <Pressable disabled={!live || s.done} accessibilityRole={live ? 'button' : undefined}
        accessibilityLabel={label + (live && !s.done ? ' 선택' : '')} onPress={choose}
        style={[styles.action, { minWidth: 30, maxWidth: 46, paddingLeft: 0, paddingRight: 6 }]}>
        <Txt variant="bodyStrong" tabular numberOfLines={1} adjustsFontSizeToFit tone={here ? 'accent' : 'muted'}>{k + 1}</Txt>
      </Pressable>
      <View style={[styles.fill, large ? styles.stack : styles.row, { gap: space.sm }]}>
        {input('kg')}
        {input('reps')}
      </View>
    </View>
    {!past && (!live || last) && (last && !s.done ?
      <Pressable accessibilityRole="button" accessibilityLabel={label + ' ' + hint + ' 적용'}
        onPress={() => actions.current.reuse(id, s.id, { kg: last[0], reps: last[1] })}
        style={({ pressed }) => [styles.row, { alignSelf: 'center', maxWidth: '100%', opacity: pressed ? 0.6 : 1 },
          chip && { gap: space.sm, paddingTop: space.xs }]}>
        {chip ? <>
          {!large && <Txt variant="small" tone="muted">최근 사용</Txt>}
          <View style={[styles.row, { flexShrink: 1, borderRadius: radius.pill, backgroundColor: colors.surface,
            paddingHorizontal: space.md, paddingVertical: 5 }]}>
            <Icon name="rotate-ccw" size={15} color={colors.accentText} />
            <Txt variant="smallStrong" tone="accent" tabular numberOfLines={1} adjustsFontSizeToFit
              style={{ flexShrink: 1 }}>{value}</Txt>
          </View>
        </> : <Txt variant="small" tone="muted" tabular style={styles.hint} numberOfLines={1} adjustsFontSizeToFit>{hint}</Txt>}
      </Pressable> :
      <Txt variant="small" tone="muted" tabular style={styles.hint} numberOfLines={1} adjustsFontSizeToFit
        aria-hidden={!last}>{hint ?? '\u00a0'}</Txt>)}
  </View>;
});

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (!minutes) return seconds + '초';
  return minutes + '분' + (seconds % 60 ? ' ' + seconds % 60 + '초' : '');
}

function RestPanel({ exercise, large, past, active, hide, apply, close }: {
  active: boolean; hide: () => void;
  exercise: Exercise; large: boolean; past: boolean; apply: (seconds: number, id?: string) => void; close: () => void;
}) {
  const [index, select] = useState<number>();
  const [seconds, type] = useState(String(exercise.sets[0]?.seconds ?? 0));
  const all = index === undefined;
  return <Panel key={index ?? 'all'} title="휴식" close={close}>
    <Txt variant="bodyStrong">{all ? '전체 세트' : index + 1 + '세트'} (초)</Txt>
    <NumberInput label="휴식 초" id="" field="seconds" active={active} value={seconds} change={type} />
    <Button label={all ? '모두 적용' : '적용'} disabled={!seconds || (!past && !all && exercise.sets[index]?.done)}
      onPress={() => apply(+seconds, all ? undefined : exercise.sets[index].id)} />
    {exercise.sets.length > 1 && <View>
      <Divider />
      {!all && <Row label="전체 세트" onPress={() => { hide(); select(undefined); }} />}
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={duration(s.seconds)} detailBelow={large}
        radioChecked={index === i} onPress={() => { hide(); select(i); type(String(s.seconds)); }} />)}
    </View>}
  </Panel>;
}
