import { router } from 'expo-router';
import { Fragment, memo, type ReactElement, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard, Platform, Pressable, FlatList, StyleSheet, type TextInputInstance, useWindowDimensions, View, type ViewInstance } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { ToastHost } from '@/components/ToastHost';
import { Button, Card, Divider, Header, Icon, Row, Txt } from '@/components/ui';
import { onBack } from '@/lib/back';
import { haptic } from '@/lib/haptics';
import { noteOpen } from '@/lib/inUse';
import { tabBeforeWorkout } from '@/lib/tabBeforeWorkout';
import { showToast } from '@/lib/toast';
import { CARD_INSET, radius, space, useTheme } from '@/theme';
import type { Tips } from '../../../../../packages/shared/workoutWriting';
import type { ExerciseGroups, OneRM, SetResult } from '../../../../../packages/shared/workoutProgram';

import { Action, Input, Link, Note, Option, Panel, Parts, revealInput, SortPanel, styles, Tile } from './Controls';
import { AddExercise } from './AddExercise';
import { AlternativeChips, type Picker, SwapNotice } from './AlternativesPicker';
import { changeDefault, parseAlternatives, perform, promoteChoice, sourceSlot, validAlternative, writeAlternatives } from './alternatives';
import { ExerciseOverlay, type MenuItem, type OverlayHandle } from './ExerciseOverlay';
import { ExerciseInfo, MemoField, MemoHistory, RecentRecords, type SaveTip, TipEditor, type Writing } from './ExerciseWriting';
import { memoBuffer, type WritingJournal } from './memoDraft';
import { FinishSheet } from './FinishSheet';
import { nextUnweighted } from './bodyweight';
import type { Issue } from './review';
import { members as roundMembers, workingTurns } from './rounds';
import { Live } from './Live';
import { NumberInput, NumberPad, PadContext, useNumberPad } from './NumberPad';
import { type Field, nextField, recordTarget, type Target } from './keypad';
import { addedSet, applyRestToAll, type AutoFields, carry, initialFollowing, type Following, reuseValues, type SetEdit } from './carry';
import {
  type BulkUndo, changeBlocks, clean, clocks, common, completeRemaining, current, type Draft, type Entry, type Exercise,
  exerciseInfo, type Lift, lift, mark, point, pointer, regroup, replaceExercise, setCounts, undoRemaining, type Values, weight,
} from './model';
import { memoIndex, previousByExercise, previousSet, type PreviousSet, type RecentSession, recentSessions } from './previous';
import { knownPlans, newExercise, type NewExercise, type Plan, restOf } from './register';
import { copy } from './program/copy';
import {
  backoffHint, groupOf, prescribedSwap, reconcile, relevantMax, sameGroup, skipWarmup, supportsGroups, timed, timeSets, updateResult, warmupIds,
} from './program/live';
import { GroupHeader, SetDetails } from './program/SetControls';
import type { ProgramView } from './program/view';
import { presses } from './useWorkoutPresses';
import { holdDraft } from './runningDraft';
import { applyPresses } from './workoutPresses';
import type { WorkoutPress } from '../../../modules/focus-live-notification';

type Mode = 'main' | 'sort' | 'members' | 'sets' | 'group' | 'add' | 'swap' | 'rest' | 'removeSet' | 'finish' | 'memos' | 'tip';
export type Commit = (d: Draft, update: boolean, end: number | undefined, meta: ExerciseGroups[]) => Promise<void>;
const byId = (v: { id: string }) => v.id;
/** One recorded exercise, written like 최근 기록: 42.5×8, 42.5×7. A skipped set is a dash. */
const performance = (sets: Lift[], unit: (s: Lift) => string) => sets.map(s =>
  s.done ? (s.kg || copy.bodyOnly) + '×' + (s.reps || '–') + unit(s) : '–');
/** What to lift, or nothing while the set is still empty. */
const goal = (s: Lift, unit: string) => [s.kg && weight(s.kg), s.reps && s.reps + unit].filter(Boolean).join(' × ');
const summary = (s: Lift) => weight(s.kg) + ' · ' + (s.reps || '–') + '회';
/** `now` in the order the owner gave to `shown`, each as it is now. */
function inOrder<T>(now: T[], shown: T[], key: (item: T) => string) {
  const place = new Map(shown.map((item, i) => [key(item), i]));
  return [...now].sort((a, b) => (place.get(key(a)) ?? now.length) - (place.get(key(b)) ?? now.length));
}
/** Only for what a press does, never for what is drawn. */
const clock = () => Date.now();
const NUMBER = 36, CHECK = 62, GAP = 4, CARD_PAD = 8, BAR = 72;
/** The set grid for this width. Last time gets its own column until large text needs the room. */
function grid(width: number, scale: number, check: boolean) {
  const inner = width - 2 * (CARD_INSET + CARD_PAD);
  const room = inner - NUMBER - 2 * GAP - (check ? CHECK + GAP : 0);
  const column = [62, 48].map(size => Math.round(size * scale)).find(size => (room - size - GAP) / 2 >= 58 * scale);
  const size = (field: number) => Math.min(20, 34 / scale, (field - 8) / 2.65 / scale);
  // 102.5 always fits. The size never changes while typing.
  return { inner, column, size: size(room / 2), narrow: column ? size((room - column - GAP) / 2) : 0 };
}
type Grid = ReturnType<typeof grid>;
/** In a browser the press would first take the focus, close the pad and move the row away from under the pointer. */
const keepFocus = (e: { preventDefault(): void }) => { if (Platform.OS === 'web') e.preventDefault(); };

/** Always beside the big key, so a press by mistake is one press to take back. */
function UndoKey({ what, scale, disabled, run }: { what: string; scale: number; disabled?: boolean; run: () => void }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={'되돌리기, ' + what} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    onPress={run} style={({ pressed }) => [styles.action, { width: 52, minHeight: BAR, paddingHorizontal: 0, gap: 2, borderRadius: radius.lg,
      opacity: disabled ? 0.4 : 1, backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
    <Icon name="rotate-ccw" color={colors.textMuted} size={18} />
    <Txt variant="smallStrong" numberOfLines={1} style={{ fontSize: Math.min(12, 12 / scale), lineHeight: Math.min(17, 17 / scale) }}>되돌리기</Txt>
  </Pressable>;
}
function exerciseNames(entries: Entry[]) {
  const names = new Set<string>();
  for (const entry of entries) for (const group of entry.blocks) {
    for (const [label] of group) names.add(exerciseInfo(label).name);
  }
  return names;
}

export function Editor({ initial, seen = 0, live, focused, logs, plans, tips, persistTip, journal, persist, commit, close, onRoutineEdit, links,
  unfinished, onNewExercise, details, view, program, openWeeks, guide, today, condition, top }: {
  details?: ExerciseGroups[]; view: ProgramView; program?: boolean;
  /** Below the name in a routine. */
  top?: ReactElement;
  /** Stands above the exercises of a running workout, less of it while the named rest is on. */
  today?: (rest?: string) => ReactElement | undefined;
  /** 오늘 컨디션 in 운동 마치기. */
  condition?: ReactElement;
  links?: Map<string, Following>;
  onRoutineEdit?: (draft: Draft, groups: ExerciseGroups[], following: Map<string, Following>) => void;
  /** A half-typed new exercise from an earlier visit. It opens where it was left. */
  unfinished?: NewExercise; onNewExercise?: (next: NewExercise) => void;
  openWeeks?: (name: string, plannedExerciseId?: string) => void;
  /** A program's own words for an exercise, by its planned id. */
  guide?: ReadonlyMap<string, string>;
  initial: Draft; /** What `presses.seen` was as `initial` was read. */ seen?: number; live: boolean; focused: boolean; logs: Entry[]; plans: Entry[];
  tips: Tips; persistTip: SaveTip; journal: WritingJournal;
  persist?: (d: Draft, preferred: Entry | undefined, meta: ExerciseGroups[]) => Promise<void>; commit: Commit; close: () => Promise<void>;
}) {
  const [own] = useState(() => holdDraft(live ? initial.id : undefined, () => {
    const meta = details ?? [];
    const warmups = warmupIds(meta);
    return { draft: initial, following: links ?? initialFollowing(initial, live), counts: setCounts(live ? initial.blocks : [], warmups),
      meta, warmups, busy: false };
  }));
  useLayoutEffect(() => own.open(), [own]);
  // As it was drawn. What a press or a dialog does starts from `own.now()`.
  const { draft: d, following, counts, meta, warmups, busy } = useSyncExternalStore(own.subscribe, own.now, own.now);
  const [detailId, showDetail] = useState<string>();
  const detail = detailId && meta.find(ex => ex.sets.some(s => s.id === detailId));
  const [mode, modeTo] = useState<Mode>(unfinished ? 'add' : 'main');
  const [adding, type] = useState<NewExercise>(unfinished ?? { name: '' });
  /** Added since 운동 추가 opened. */
  const [added, setAdded] = useState<string[]>([]);
  const actions = useRef<EditorActions>(null!);
  const overlay = useRef<OverlayHandle>(null);
  const [target, select] = useState('');
  const [query, typeName] = useState('');
  const [reuseSwap, setReuseSwap] = useState(false);
  const [expanded, expand] = useState(() => {
    const exercises = d.blocks.flat();
    if (!live) return new Set(exercises.length <= 3 ? exercises.map(byId) : []);
    const active = current(d, warmups);
    return new Set(active ? [active.exercise.id] : []);
  });
  const [remove, ask] = useState<{ title: string; label?: string; run: () => void }>();
  /** The exercise whose remaining sets are asked about. */
  const [confirmAll, askAll] = useState<string>();
  const [bulk, setBulk] = useState<BulkUndo>();
  /** The numbers a press on 지난번 replaced, until anything else changes. */
  const [reused, setReused] = useState<{ before: Exercise[][]; after: Exercise[][]; following: Map<string, Following> }>();
  const undoReuse = reused?.after === d.blocks ? reused : undefined;
  /** Finished sets without a weight that the user said were 맨몸. */
  const [confirmed, confirmBodyweight] = useState<ReadonlySet<string>>(() => new Set());
  const [error, report] = useState(false);
  const { height, width, fontScale } = useWindowDimensions();
  const [line, measure] = useState(20);
  const scale = Math.max(fontScale, line / 20);
  const large = width / scale < 306;
  const layout = useMemo(() => grid(width, scale, live || !!initial.start), [width, scale, live, initial.start]);
  const { target: pad, open: showPad, controls } = useNumberPad();
  const [shown, showKeyboard] = useState(false);
  // The keyboard can disappear while this screen's listeners are detached.
  const keyboard = shown && Keyboard.isVisible();
  const hidePad = useCallback(() => { showPad(undefined); showKeyboard(false); Keyboard.dismiss(); }, [showPad]);
  useEffect(() => { if (!focused && pad) showPad(undefined); }, [focused, pad, showPad]);
  const [stale, setStale] = useState(false);
  const [memoActive, setMemoActive] = useState(false);
  const typing = !!pad || memoActive || keyboard;
  const compact = typing || height < 560;
  const jump = useRef<Issue | null>(null);
  const [correction, queueCorrection] = useState<Issue | null>(null);
  const [jumpCount, requestJump] = useState(0);
  const serial = useRef(0);
  const memoInput = useRef<TextInputInstance>(null);
  const [buffer] = useState(() => memoBuffer(initial.id, value => {
    const write = live ? journal.live(value) : journal.history(own.now().draft, value);
    void write.catch(() => report(true));
  }));
  const writing = useMemo<Writing>(() => ({
    attach: node => { memoInput.current = node; setMemoActive(!!node); },
    begin: () => { memoInput.current?.blur(); showPad(undefined); },
    reveal: () => actions.current.reveal(),
    records: node => actions.current.records(node),
    flush: () => actions.current.flush(),
    buffer,
  }), [buffer, showPad]);
  useEffect(() => {
    if (!focused) {
      memoInput.current?.blur();
      writing.buffer.commit();
      return;
    }
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') writing.buffer.commit();
    });
    return () => { listener.remove(); writing.buffer.commit(); };
  }, [focused, writing]);
  const appendFrame = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    serial.current++;
    if (appendFrame.current !== undefined) cancelAnimationFrame(appendFrame.current);
  }, []);
  const scroll = useRef<FlatList<Exercise[]>>(null);
  const activeRow = useRef<ViewInstance>(null);
  const offset = useRef(0);
  const reveal = () => {
    if (pad) return;
    const list = scroll.current?.getNativeScrollRef();
    const input = memoInput.current;
    if (!list || !input?.isFocused()) return revealInput(list ?? null);
    list.measureInWindow((_x, top, _w, h) => input.measureInWindow((_l, y, _width, fieldHeight) => {
      if (input !== memoInput.current || list !== scroll.current?.getNativeScrollRef() || !fieldHeight) return;
      if (y < top + 4 || y + fieldHeight > top + h - 4) {
        list.scrollTo({ y: Math.max(0, offset.current + y - top - (h - fieldHeight) / 2), animated: false });
      }
    }));
  };
  const { colors } = useTheme();
  const past = !live && !!initial.start;
  const [before] = useState(() => initial.start || Date.now());
  const [memoBefore] = useState(() => live ? initial.start : Date.now());
  const memos = useMemo(() => memoIndex(logs, memoBefore), [logs, memoBefore]);
  const routineId = initial.source?.id;
  const sessions = useMemo(() => past ? [] : recentSessions(logs, before, routineId), [past, logs, before, routineId]);
  const previous = useMemo(() => previousByExercise(sessions, routineId), [sessions, routineId]);
  const spot = useMemo(() => live ? current(d, warmups) : undefined, [live, d, warmups]);
  const exercise = mode !== 'main' && target ? d.blocks.flat().find(e => e.id === target) : undefined;
  const group = exercise && d.blocks.find(g => g.includes(exercise));
  const units = useRef(new Map<string, (number | undefined)[]>());
  const historyNames = useRef<{ logs: Entry[]; names: Set<string> }>(null);
  const [suggestions, suggest] = useState<string[]>([]);

  // Follow the active set when it changes. Manual scrolling and folding are
  // left alone between checks, including while the user edits a later card.
  const activeId = live ? spot?.set.id : undefined;
  const padId = pad?.field !== 'seconds' ? pad?.id : undefined;
  const padExercise = padId && padId !== activeId
    ? d.blocks.find(g => g.some(e => e.sets.some(s => s.id === padId)))?.find(e => e.sets.some(s => s.id === padId))
    : spot?.exercise;
  const activeIndex = padId ? d.blocks.findIndex(g => !!padExercise && g.includes(padExercise)) :
    spot ? d.blocks.indexOf(spot.group) : -1;
  const followId = padId ?? (spot && expanded.has(spot.exercise.id) ? activeId : undefined);
  const inList = mode === 'main' || mode === 'finish';
  // Long texts fold and unfold with a rest, which moves the rows under them.
  const resting = !!d.rest;
  useEffect(() => {
    if (inList && offset.current) scroll.current?.scrollToOffset({ offset: offset.current, animated: false });
  }, [inList]);
  useEffect(() => {
    if (!followId || !inList || !focused) return;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const revealRow = () => {
      if (memoInput.current?.isFocused()) return;
      const list = scroll.current?.getNativeScrollRef(), row = activeRow.current;
      if (!row && activeIndex >= 0 && activeIndex < actions.current.draft().blocks.length) {
        // A folded, off-window issue may need an estimated scroll before
        // FlatList mounts the real row. Stop on navigation or a new target.
        scroll.current?.scrollToIndex({ index: activeIndex, animated: false });
        if (++attempts < 8) retry = setTimeout(revealRow, 80);
      }
      if (!list || !row) return;
      list.measureInWindow((_x, top, _w, height) => row.measureInWindow((_left, y, _width, h) => {
        if (cancelled || row !== activeRow.current || list !== scroll.current?.getNativeScrollRef()) return;
        // Leave the set after it in sight too, when there is room.
        const after = height > 3 * h ? h : 0;
        // While resting, also the one just done: its RPE is given there.
        const before = resting ? after : 0;
        if (y - before < top || y + h + after > top + height) {
          list.scrollTo({ y: Math.max(0, offset.current + y - top - (height - h) / 2), animated: false });
        }
      }));
    };
    const frame = requestAnimationFrame(revealRow);
    return () => { cancelled = true; cancelAnimationFrame(frame); clearTimeout(retry); };
  }, [followId, activeIndex, inList, focused, compact, large, pad?.field, height, width, jumpCount, resting]);

  // A card opened at the bottom edge can otherwise show only its up arrow.
  // Reveal the start of the body once, without following subsequent scrolls.
  const opening = useRef<ViewInstance | null>(null);
  const revealBelow = useCallback((node: ViewInstance, desired: number, keepAbove = 0) => {
    const list = scroll.current?.getNativeScrollRef();
    list?.measureInWindow((_x, top, _w, height) => node.measureInWindow((_left, y, _width, h) => {
      if (list !== scroll.current?.getNativeScrollRef() || !h) return;
      const room = top + height - y - h;
      const reveal = Math.min(y - top - keepAbove, desired - room);
      if (reveal > 0) list.scrollTo({ y: offset.current + reveal, animated: false });
    }));
  }, []);
  useEffect(() => {
    const header = opening.current;
    opening.current = null;
    if (!header) return;
    const frame = requestAnimationFrame(() => revealBelow(header, large ? 340 : 220));
    return () => cancelAnimationFrame(frame);
  }, [expanded, large, revealBelow]);
  function toggle(id: string, header: ViewInstance | null) {
    if (pad || memoInput.current) hidePad();
    const next = new Set(expanded);
    opening.current = next.has(id) ? null : header;
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expand(next);
  }
  function go(next: Mode = 'main', id?: string) {
    hidePad();
    const { draft: d } = own.now();
    // Free search can find old names beyond the hint window. Build that
    // separate list only on demand, never during a render or on each key.
    if (next === 'swap') {
      if (historyNames.current?.logs !== logs) historyNames.current = { logs, names: exerciseNames(logs) };
      suggest([...new Set([...d.blocks.flat().map(e => e.name), ...historyNames.current.names, ...exerciseNames(plans), ...common])]);
    }
    if (mode === 'tip' && exercise) void journal.tip(exercise.name, null).catch(() => report(true));
    if (id) select(id);
    if (next === 'finish') setStale(clocks(d).stale);
    if (mode === 'add' && added.length) {
      // One new exercise opens for its numbers. After several, the list reads better folded.
      if (added.length === 1) expand(ids => new Set(ids).add(added[0]));
      // A running workout stays on its current set.
      if (!live) {
        if (appendFrame.current !== undefined) cancelAnimationFrame(appendFrame.current);
        appendFrame.current = requestAnimationFrame(() => scroll.current?.scrollToEnd());
      }
    }
    if (next === 'add') setAdded([]);
    modeTo(next);
  }
  const find = (id: string) => own.now().draft.blocks.flat().find(e => e.id === id);
  /** `next` comes from `own.now()`, in the same breath. */
  function edit(next: Draft, nextFollowing = own.now().following, valueOnly = false, preferred?: Entry, changes?: ExerciseGroups[]) {
    const now = own.now();
    if (now.busy) return;
    if (details && !valueOnly && !supportsGroups(next)) {
      showToast(copy.limit, { tone: 'error' });
      return;
    }
    const groups = changes ?? (details && !valueOnly && next.blocks !== now.draft.blocks ? reconcile(next, now.meta) : now.meta);
    const ignore = groups === now.meta ? now.warmups : warmupIds(groups);
    const recount = live && (!valueOnly || groups !== now.meta);
    own.set({ ...now, draft: next, following: nextFollowing, meta: groups, warmups: ignore,
      counts: recount ? setCounts(next.blocks, ignore) : now.counts });
    if (!live) return onRoutineEdit?.(next, groups, nextFollowing);
    if (!valueOnly) {
      const nextSpot = current(next, ignore);
      if (nextSpot && nextSpot.set.id !== current(now.draft, now.warmups)?.set.id) expand(new Set([nextSpot.exercise.id]));
    }
    return persistDraft(next, preferred, groups);
  }
  function persistDraft(next: Draft, preferred: Entry | undefined, groups: ExerciseGroups[]) {
    if (!persist) return;
    writing.buffer.cancel();
    const n = ++serial.current;
    const write = persist(writing.buffer.apply({ ...next, source: initial.source }), preferred, groups);
    const saved = journal.checkpoint(write);
    own.saving(saved);
    void saved.then(() => { if (n === serial.current) report(false); })
      .catch(() => {
        if (preferred) showToast('기본 운동을 저장하지 못했어요.', { tone: 'error' });
        if (n === serial.current) report(true);
      });
    return saved;
  }
  /** What a program prescribes keeps its unit after a swap. An exercise added by hand takes that of the new one. */
  function swapUnits(next: Draft, id: string, name: string) {
    const { draft: d, meta } = own.now();
    const groups = program && details && reconcile(next, meta);
    const info = groups && groups.find(e => e.id === id);
    if (!info || info.plannedExerciseId) return;
    const old = !live && d.blocks.flat().find(e => e.id === id);
    if (old) {
      // The numbers of an older log stay through a swap, so going back to a name brings back its unit.
      units.current.set(id + '/' + clean(old.name), info.sets.map(s => timed(groupOf(info, s.id))));
      const own = units.current.get(id + '/' + clean(name));
      if (own) return timeSets(groups, id, own);
    }
    const plan = knownPlans(logs, plans, view.readable, view.logs, sessions).known.get(clean(name));
    // Numbers already in an older log stay as they are when nothing is known about the new name.
    return plan || live ? timeSets(groups, id, plan?.seconds) : undefined;
  }
  function switchExercise(ex: Exercise, name: string, reuse: boolean, preferred?: Entry) {
    const { draft: d, following, meta } = own.now();
    const changed = perform(writing.buffer.apply(d), ex, name, previous, reuse);
    const prior = program && meta.find(e => e.id === ex.id);
    const next = prior && prior.plannedExerciseId ? prescribedSwap(changed, prior) : changed;
    const first = ex.sets.find(s => !s.done);
    if (ex.name === name || !first) {
      if (preferred) edit(d, following, true, preferred);
      return;
    }
    const moved = next.blocks.flat().find(e => e.sets.some(s => s.id === first.id));
    if (!moved) return;
    if (confirmed.size) {
      const keep = new Set(confirmed);
      for (const set of moved.sets) keep.delete(set.id);
      confirmBodyweight(keep);
    }
    const auto = new Map(following);
    auto.delete(ex.id);
    const suggested = initialFollowing({ ...next, blocks: [[moved]] }, true).get(moved.id);
    if (suggested) auto.set(moved.id, suggested);
    if (moved.id !== ex.id) {
      const open = new Set(expanded);
      open.delete(ex.id);
      open.add(moved.id);
      expand(open);
      if (current(d, own.now().warmups)?.set.id === first.id) requestJump(n => n + 1);
    }
    edit(next, auto, false, preferred, swapUnits(next, moved.id, name));
  }
  function applyChoice(picker: Picker, name: string, save: boolean, reuse: boolean) {
    const ex = find(picker.id);
    if (own.now().busy || !ex || ex.name !== picker.current) return;
    if (!live) {
      replace(ex.id, now => ({ ...now, ...promoteChoice(now, name) }));
      return;
    }
    const source = initial.source;
    if (picker.sourceLabel !== sourceSlot(source, ex.id)?.[0]) {
      showToast('기본 운동이 바뀌었어요. 다시 선택해 주세요.', { why: 'blocked' });
      return;
    }
    // Older sessions with ambiguous labels have no safe routine target.
    // Rotate their local choices so a single alternative still swaps back.
    let local = ex;
    if (!picker.sourceLabel && validAlternative(ex.name)) local = { ...ex, note: promoteChoice(ex, name).note };
    else if (picker.sourceLabel && !picker.names.length && name !== picker.original) {
      local = { ...ex, note: writeAlternatives(picker.original, ex.note, [name]) };
    }
    switchExercise(local, name, reuse, save && source ? changeDefault(source, ex.id, name) : undefined);
  }
  function blocks(change: (now: Exercise[][]) => Exercise[][]) {
    if (bulk) setBulk(undefined);
    const { draft: d } = own.now();
    edit(changeBlocks(d, change(d.blocks)));
  }
  function replace(id: string, change: (now: Exercise) => Exercise) {
    blocks(now => now.map(g => g.map(e => e.id === id ? change(e) : e)));
  }
  function updateSets(id: string, change: (now: Exercise, following?: Following) => { sets: Lift[]; following?: Following } | undefined) {
    // Value edits and appends preserve IDs, the rest timer and selection.
    const { draft: d, following } = own.now();
    const ex = find(id), result = ex && change(ex, following.get(id));
    if (!result) return;
    const auto = result.following;
    const next = auto && auto !== following.get(id) ? new Map(following).set(id, auto) : following;
    edit({ ...d, blocks: replaceExercise(d.blocks, { ...ex, sets: result.sets }) }, next, ex.sets.length === result.sets.length);
  }
  /** `was`: the state of the set that was pressed. If it is not that any more, what was wanted is done already. */
  function check(id: string, was: boolean) {
    const { draft: d, warmups } = own.now();
    if (!d.blocks.some(g => g.some(e => e.sets.some(s => s.id === id && s.done === was)))) return;
    setBulk(undefined);
    const next = mark(d, id, clock(), warmups);
    if (next.undo?.id === id) haptic.tap();
    edit(next);
    hidePad();
  }
  function completeAll() {
    const { draft: d, warmups } = own.now();
    const open = confirmAll && find(confirmAll)?.sets.find(s => !s.done && !warmups.has(s.id));
    if (!open) return;
    // A press may have gone on to a partner since it was asked.
    const here = current(d, warmups)?.exercise.id === confirmAll;
    const result = completeRemaining(here ? d : { ...d, selected: point(d.selected, open.id) }, clock(), warmups);
    if (!result) return;
    setBulk(result.before);
    edit(result.next);
  }
  function undoAll() {
    if (!bulk) return;
    edit(undoRemaining(own.now().draft, bulk));
    setBulk(undefined);
  }
  function reuse(id: string, setId: string, values: Values) {
    const { draft: d, following, meta } = own.now();
    const ex = find(id);
    if (!ex) return;
    const result = reuseValues(ex.sets, following.get(id), setId, values, sameGroup(meta, id, setId));
    const after = replaceExercise(d.blocks, { ...ex, sets: result.sets });
    setReused({ before: d.blocks, after, following });
    // Both numbers are in, and 되돌리기 is on the bar the pad covers.
    hidePad();
    edit({ ...d, blocks: after }, result.following ? new Map(following).set(id, result.following) : following, true);
  }
  function restoreReused() {
    const { draft: d } = own.now();
    if (reused?.after === d.blocks) edit({ ...d, blocks: reused.before }, reused.following, true);
  }
  // A second press this soon is the same press, and must not finish the next set as well. Android times the touch
  // itself, so a busy screen never makes two presses look closer than they were.
  const recorded = useRef({ touch: 0, wall: 0 });
  const byPress = useRef({ id: '', wall: 0 });
  function press(list: WorkoutPress[]): Promise<void> | undefined {
    const now = own.now();
    if (now.busy) return;
    const through = pointer(now.draft.selected).through;
    const done = list.findLast(row => row.kind === 'done' && row.n > through);
    if (done) {
      setBulk(undefined);
      recorded.current = { touch: 0, wall: clock() };
      byPress.current = { id: done.key, wall: clock() };
      // As after a check here, its next digit would change a set that is done.
      if (pad?.id === done.key) hidePad();
    }
    return edit(applyPresses(now.draft, list, now.meta)) ?? undefined;
  }
  function sameRecordPress(touch: number) {
    const wall = clock(), last = recorded.current;
    const since = touch && last.touch ? touch - last.touch : wall - last.wall;
    if (since >= 0 && since < 400) return true;
    recorded.current = { touch, wall };
    return false;
  }
  const recording = live && pad ? recordTarget(d.blocks, pad) : undefined;
  function nextInput() {
    const { draft: d, meta, warmups } = own.now();
    if (recording) {
      if (recording.ready && !sameRecordPress(0)) check(recording.id, false);
      return;
    }
    if (live && pad?.field === 'kg' && d.blocks.some(g => g.some(e => e.sets.some(s => s.done && s.id === pad.id)))) {
      const id = nextUnweighted(d.blocks, meta, pad.id, confirmed);
      return id ? showPad({ id, field: 'kg' }) : hidePad();
    }
    const next = pad && nextField(d.blocks, pad, past, warmups);
    if (!next) return hidePad();
    if (next.id !== pad?.id) {
      if (live) edit({ ...d, selected: point(d.selected, next.id) });
      if (!live || next.id === current(d, warmups)?.set.id) {
        const ex = d.blocks.flat().find(e => e.sets.some(s => s.id === next.id));
        if (ex && !expanded.has(ex.id)) expand(ids => new Set(ids).add(ex.id));
      }
    }
    showPad(next);
  }
  function save(update = false, end?: number) {
    if (own.now().busy) return;
    // What was pressed up to now belongs to it.
    const waiting = live ? presses.take(initial.id) : [];
    if (waiting.length) void press(waiting)?.catch(() => {});
    const now = own.now();
    own.set({ ...now, busy: true });
    writing.buffer.cancel();
    void commit(writing.buffer.apply(now.draft), update, end, now.meta).then(over, () => { unlock(); if (live) modeTo('main'); });
  }
  const over = () => { if (live) presses.over(initial.id); };
  function unlock() {
    own.set({ ...own.now(), busy: false });
    report(true);
    if (live) presses.retry();
  }
  // Sheet calls onExited while scheduling its unmount. Wait for that commit
  // (including the modal's focus restoration) before focusing a number field.
  useEffect(() => {
    if (!correction) return;
    const frame = requestAnimationFrame(() => {
      queueCorrection(null);
      actions.current.correct(correction);
    });
    return () => cancelAnimationFrame(frame);
  }, [correction]);
  function correct(issue: Issue) {
    const { draft: d, following } = own.now();
    if (busy || !focused || mode !== 'main') return;
    const ex = d.blocks.flat().find(e => e.id === issue.exerciseId);
    const set = ex?.sets.find(s => s.id === issue.first.id);
    if (!ex || !set) return;
    expand(ids => new Set(ids).add(ex.id));
    if (!set.done) edit({ ...d, selected: point(d.selected, set.id) }, following, true);
    if (issue.field || !set.reps) showPad({ id: set.id, field: issue.field ?? 'reps' });
    requestJump(n => n + 1);
  }
  /** The workout runs on behind the tab it was opened from. */
  function leave() {
    if (router.canGoBack()) router.back();
    else router.navigate(tabBeforeWorkout());
  }
  function cancel() {
    if (own.now().busy) return;
    own.set({ ...own.now(), busy: true });
    writing.buffer.cancel();
    void close().then(over, unlock);
  }
  useEffect(() => {
    if (!focused) return;
    const show = Keyboard.addListener('keyboardDidShow', () => showKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => { showKeyboard(false); memoInput.current?.blur(); });
    return () => { show.remove(); hide.remove(); };
  }, [focused]);
  // Back is taken only while this tab is in front, but an edit is unsaved behind another tab too.
  useEffect(() => noteOpen(), []);
  useEffect(() => {
    if (!focused) return;
    return onBack(() => {
      if (overlay.current?.dismissMenu()) return true;
      if (memoInput.current?.isFocused()) memoInput.current.blur();
      else if (pad) hidePad();
      else if (overlay.current?.dismissPicker()) return true;
      else if (keyboard) hidePad();
      else if (mode !== 'main') actions.current.back();
      else if (live) actions.current.leave();
      else void close();
      return true;
    });
  }, [focused, mode, live, close, pad, hidePad, keyboard]);

  function addSet(id: string) {
    updateSets(id, (ex, auto) => {
      const last = live ? previousSet(previous(ex.name), ex.sets.length) : undefined;
      const set = { ...lift(ex.sets[ex.sets.length - 1], last), done: past };
      return { sets: [...ex.sets, set], following: past ? undefined : addedSet(auto, set) };
    });
  }
  function freeSwap(picker: Picker) {
    typeName(picker.current);
    setReuseSwap(false);
    go('swap', picker.id);
  }
  function swap(name: string) {
    const ex = exercise && find(exercise.id);
    if (!name.trim() || !ex) return;
    if (live) switchExercise(ex, name.trim(), reuseSwap);
    else {
      const { draft: d, following } = own.now();
      const next = changeBlocks(d, replaceExercise(d.blocks, { ...ex, name: name.trim() }));
      edit(next, following, false, undefined, swapUnits(next, ex.id, name));
    }
    go();
  }
  function typeNew(next: NewExercise) {
    type(next);
    onNewExercise?.(next);
  }
  function register(name: string, plan: Plan) {
    const { draft: d, following, meta } = own.now();
    const made = newExercise(name, live ? plan : { ...plan, last: undefined });
    const next = changeBlocks(d, [...d.blocks, [made.exercise]]);
    if (details && !supportsGroups(next)) {
      showToast(copy.limit, { tone: 'error' });
      return false;
    }
    const groups = details && timeSets(reconcile(next, meta), made.exercise.id, plan.seconds);
    edit(next, past ? following : new Map(following).set(made.exercise.id, made.following), false, undefined, groups);
    setAdded(ids => [...ids, made.exercise.id]);
    return true;
  }

  // Stable dispatch to the last committed render. A memoized sibling must
  // never write an old copy of the draft over a more recent set edit.
  const advance = useCallback(() => actions.current.nextInput(), []);
  useLayoutEffect(() => {
    actions.current = {
      draft: () => d, back: () => go(), leave, press,
      toggle, reveal, addSet, nextInput, correct,
      // The same set checked here and in the status bar at once is one check, not one taken back.
      check: (id, was) => { if (byPress.current.id !== id || Date.now() - byPress.current.wall >= 400) check(id, was); },
      // The pad may be open on a set that is about to be done: its next digit would change that set.
      all: id => { hidePad(); askAll(id); },
      details: id => { hidePad(); showDetail(id); },
      skip: (ex, groupId) => {
        hidePad();
        const { draft: d, following, meta } = own.now(), now = find(ex.id);
        if (now) edit({ ...d, selected: point(d.selected, null) }, following, false, undefined, skipWarmup(meta, now, groupId));
      },
      fill: (ex, groupId) => {
        const info = own.now().meta.find(entry => entry.id === ex.id);
        updateSets(ex.id, (now, auto) => info && backoffHint(now, info, groupId, auto)?.fill());
      },
      records: node => revealBelow(node, large ? 164 : 128, 56),
      flush: () => {
        const { draft, meta, busy } = own.now();
        if (live && !busy) persistDraft(draft, undefined, meta);
      },
      tip: id => go('tip', id),
      pick: picker => { hidePad(); overlay.current?.pick(picker); },
      menu: (picker, anchor) => {
        const { draft: d, meta } = own.now();
        const ex = find(picker.id);
        const members = ex && d.blocks.find(g => g.includes(ex));
        if (!ex || !members) return;
        const times = ex.sets.map(s => s.seconds);
        const min = times.reduce((a, b) => Math.min(a, b), times[0] ?? 0);
        const max = times.reduce((a, b) => Math.max(a, b), 0);
        const items: MenuItem[] = [
          { icon: 'repeat', label: '운동 바꾸기', run: () => past ? freeSwap(picker) : actions.current.pick(picker) },
          { icon: 'book-open', label: '지난 메모', run: () => go('memos', ex.id) },
          { icon: 'clock', label: '휴식 타이머', detail: (min === max ? min : min + '–' + max) + '초', run: () => go('rest', ex.id) },
        ];
        if (!program) items.splice(2, 0, { icon: 'zap', label: tips.get(clean(ex.name))?.[0]?.text ? '팁 수정' : '팁 추가', run: () => go('tip', ex.id) });
        if (openWeeks) items.splice(1, 0, { icon: 'bar-chart-2', label: copy.four,
          run: () => openWeeks(ex.name, meta.find(m => m.id === ex.id)?.plannedExerciseId) });
        if (ex.sets.length > 1) items.push(
          { icon: 'move', label: '세트 순서', run: () => go('sets', ex.id) },
          { icon: 'minus-circle', label: '세트 삭제', danger: true, run: () => go('removeSet', ex.id) },
        );
        items.push({ icon: 'trash-2', label: '운동 삭제', danger: true, run: () => {
          hidePad();
          ask({ title: ex.name + ' 운동을 삭제할까요?', run: () => {
            blocks(now => now.map(g => g.filter(e => e.id !== ex.id)).filter(g => g.length));
          } });
        } });
        const turns = roundMembers(members);
        const grouped = turns.length > 1;
        const other = d.blocks.length > 1;
        if (other) items.push({ icon: 'link', divider: true, label: grouped ? '묶음 운동에 추가' : '묶음 운동 만들기',
          run: () => go('group', ex.id) });
        if (grouped) items.push(
          { icon: 'move', divider: !other, label: '묶음 운동 순서', run: () => go('members', ex.id) },
          { icon: 'minus', label: '이 운동만 빼기', run: () => { hidePad(); blocks(now => regroup(now, ex.id)); } },
        );
        if (turns.length > 2) items.push({ icon: 'layers', label: '묶음 운동 풀기', run: () => {
          hidePad();
          blocks(now => now.flatMap(g => g.some(e => e.id === ex.id) ? roundMembers(g).map(e => e.parts ?? [e]) : [g]));
        } });
        overlay.current?.menu(anchor, items);
      },
      choose: id => {
        const { draft: d } = own.now();
        // Done meanwhile, there is nothing to go to.
        if (d.blocks.some(g => g.some(e => e.sets.some(s => s.id === id && !s.done)))) edit({ ...d, selected: point(d.selected, id) });
      },
      note: (id, text, names) => replace(id, ex => ({ ...ex, note: writeAlternatives(ex.name, text, names) })),
      reuse: (id, setId, values) => { if (!past) reuse(id, setId, values); },
      value: (id, setId, change) => {
        const { meta } = own.now(), ex = find(id);
        if (!ex) return;
        if (details && !('done' in change)) {
          const duration = timed(groupOf(meta.find(row => row.id === id), setId));
          if ((change.field === 'reps' && (change.value.length > 9 || (duration && +change.value > 86400))) ||
            (change.field === 'kg' && change.value.length > 16)) return;
        }
        if (past) {
          const patch = 'done' in change ? change : { [change.field]: change.value };
          updateSets(id, () => ({ sets: ex.sets.map(s => s.id === setId ? { ...s, ...patch } : s) }));
        } else if (!('done' in change) && live && change.field !== 'seconds' && pad?.id === setId &&
          pad.field === change.field && ex.sets.some(s => s.id === setId && s.done)) {
          // Correct a checked omission in place. Do not toggle the check,
          // restart rest, or carry this correction into later sets.
          updateSets(id, () => ({ sets: ex.sets.map(s => s.id === setId ? { ...s, [change.field]: change.value } : s) }));
        } else if (!('done' in change)) {
          updateSets(id, (_, auto) => carry(ex.sets, auto, setId, change, sameGroup(meta, id, setId)));
        }
      },
    };
  });

  useEffect(() => {
    if (live) return presses.open(initial.id, seen, list => actions.current.press(list));
  }, [live, initial.id, seen]);

  const valid = !!d.name.trim() && !!d.blocks.length;
  function panel() {
    if (mode === 'memos' && exercise) return <MemoHistory name={exercise.name} lines={memos.get(clean(exercise.name))} close={() => go()} />;
    if (mode === 'tip' && exercise) return <TipEditor name={exercise.name} tips={tips.get(clean(exercise.name))}
      journal={journal} save={persistTip} close={() => go()} />;
    if (mode === 'sort') return <SortPanel title="운동 순서" items={d.blocks} keyOf={g => g[0].id}
      change={next => blocks(now => inOrder(now, next, g => g[0].id))}
      describe={g => {
        const members = roundMembers(g);
        return (members.length > 1 ? '묶음 운동 · ' : '') +
          members.map(e => e.parts?.map(p => p.name).join(' → ') ?? e.name).join(' + ');
      }} close={() => go()} />;
    if (mode === 'members' && group) return <SortPanel title="묶음 운동 순서" items={roundMembers(group)} keyOf={byId}
      describe={e => e.parts?.map(p => p.name).join(' → ') ?? e.name}
      change={next => blocks(now => now.map(g => g.some(e => e.id === exercise?.id) ? inOrder(g, next.flatMap(e => e.parts ?? [e]), byId) : g))} close={() => go()} />;
    if (mode === 'sets' && exercise) return <SortPanel title="세트 순서" items={exercise.sets} keyOf={byId}
      describe={(s, i) => (i + 1) + '세트 · ' + summary(s) + ' · ' + s.seconds + '초' + (s.done ? ' · 완료' : '')}
      change={sets => replace(exercise.id, ex => ({ ...ex, sets: inOrder(ex.sets, sets, byId) }))} close={() => go()} />;
    if (mode === 'add') {
      const here = d.blocks.flat(), latest = here.findLast(e => added.includes(e.id));
      return <AddExercise value={adding} change={typeNew} add={register} latest={latest} here={here} recent={sessions} {...{ logs, plans, view, program, large }}
        undo={() => {
          const { draft } = own.now();
          edit(changeBlocks(draft, draft.blocks.filter(g => g[0].id !== latest?.id)));
          setAdded(ids => ids.filter(id => id !== latest?.id));
        }} resting={pad?.field === 'seconds'} close={() => go()} />;
    }
    if (mode === 'swap') {
      const swapping = live && exercise;
      const remaining = swapping ? exercise.sets.filter(s => !s.done).length : 0;
      const pickName = (value: string) => { typeName(value); setReuseSwap(false); };
      return <Panel title="운동 바꾸기" close={() => go()}>
        <Input auto label="운동 이름" value={query} change={pickName} />
        {swapping && !!query.trim() && query.trim() !== swapping.name && <SwapNotice done={swapping.sets.length - remaining}
          scale={scale} remaining={remaining} prior={previous(query)} reuse={reuseSwap} toggle={() => setReuseSwap(!reuseSwap)} />}
        <Button disabled={!query.trim() || (!!swapping && (!remaining || swapping.name === query.trim()))}
          label="운동 바꾸기" onPress={() => swap(query)} />
        {suggestions.filter(n => query === exercise?.name || clean(n).includes(clean(query))).slice(0, 18).map(n =>
          <Pressable key={n} accessibilityLabel={n} accessibilityRole="button" style={styles.line}
            onPress={() => swapping ? pickName(n) : swap(n)}><Txt>{n}</Txt></Pressable>)}
      </Panel>;
    }
    if (mode === 'group' && group && exercise) return <Panel title="묶음 운동 만들기" close={() => go()}>
      {d.blocks.filter(g => g !== group).flatMap(g => roundMembers(group).length === 1 ? [g] : roundMembers(g).map(e => [e])).map(g =>
        <Option key={g[0].id} label={g.map(e => e.name).join(' + ')} run={() => {
          const single = roundMembers(group).length === 1;
          blocks(now => single ? regroup(now, exercise.id, g[0].id) : regroup(now, g[0].id, exercise.id));
          go();
        }} />)}
    </Panel>;
    if (mode === 'rest' && exercise) return <RestPanel exercise={exercise} large={large} past={past} active={pad?.field === 'seconds'}
      hide={hidePad}
      apply={(seconds, id) => {
        updateSets(exercise.id, ({ sets }, auto) => past ? { sets: sets.map(s => !id || s.id === id ? { ...s, seconds } : s) }
          : id ? carry(sets, auto, id, { field: 'seconds', value: seconds }) : applyRestToAll(sets, auto, seconds));
        go();
      }} close={() => go()} />;
    if (mode === 'removeSet' && exercise) return <Panel title="세트 삭제" close={() => go()}>
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={summary(s)} detailBelow={large}
        onPress={() => ask({ title: (i + 1) + '세트를 삭제할까요?', run: () => {
          replace(exercise.id, ex => ex.sets.length > 1 ? { ...ex, sets: ex.sets.filter(row => row.id !== s.id) } : ex); go();
        } })} />)}
    </Panel>;

    const head = live ? today?.(d.rest?.from) : undefined;
    const timedSpot = spot && timed(groupOf(meta.find(row => row.id === spot.exercise.id), spot.set.id));
    const target = spot && goal(spot.set, timedSpot ? copy.seconds : copy.times);
    const addExercise = () => go('add');
    // A name still waiting there is not forgotten.
    const addLabel = ['운동 추가', adding.name.trim()].filter(Boolean).join(' · ');
    const tools = <View style={styles.wrap}>
      <Tile icon="plus" text={addLabel} scale={scale} run={addExercise} />
      {live && d.blocks.length > 1 && <Tile icon="move" text="운동 순서" scale={scale} run={() => go('sort')} />}
      {!live && undoReuse && <Tile icon="rotate-ccw" text="되돌리기" label="되돌리기, 지난 기록 적용 취소" scale={scale} run={restoreReused} />}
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
        scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.pad, { gap: space.sm }, !!head && { paddingTop: 0 }]}
        ListHeaderComponent={live ? head : <>
          <Input label={past ? '운동 이름' : '루틴 이름'} value={d.name} change={name => edit({ ...own.now().draft, name })}
            auto={!past && !d.name && !d.blocks.length} />
          {top}
        </>}
        ListFooterComponent={live && d.blocks.length ? tools : undefined}
        renderItem={({ item }) => <ExerciseCard group={item} source={live ? initial.source : null} meta={meta} max={view.max} program={program} guide={guide} layout={layout} warmups={warmups}
          rest={item.some(e => expanded.has(e.id)) ? d.rest?.from : undefined}
          all={live && spot?.group === item ? spot.exercise.id : undefined} activeExercise={live ? padExercise?.id : undefined} activeId={live ? followId : undefined} padExercise={pad && padExercise?.id}
          {...{ expanded, following, previous, memos, tips, writing, scale, pad, live, past, large, actions, activeRow }} />} />
      {!pad && !memoActive && <View key={scale} style={{ paddingHorizontal: CARD_INSET, paddingVertical: space.sm, backgroundColor: colors.surface,
        borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
        {!live ? tools : !d.blocks.length ? <Button label={addLabel} icon="plus" onPress={addExercise} /> :
          <View style={[styles.row, { gap: space.sm }]}>
            {undoReuse ? <UndoKey what="지난 기록 적용 취소" scale={scale} run={restoreReused} />
              : bulk ? <UndoKey what="모두 완료 취소" scale={scale} run={undoAll} />
              : <UndoKey what="완료 취소" scale={scale} disabled={!d.undo} run={() => check(d.undo!.id, true)} />}
            <Pressable accessibilityRole="button"
              accessibilityLabel={spot ? [spot.index + 1 + '세트 완료하기', target, spot.exercise.name].filter(Boolean).join(', ') : '마치기'}
              onPress={e => {
                if (sameRecordPress(e.nativeEvent.timestamp || 0)) return;
                if (spot) check(spot.set.id, false);
                else go('finish');
              }}
              style={({ pressed }) => [styles.fill, styles.action, { backgroundColor: colors.accent, minHeight: BAR, paddingHorizontal: 10,
                borderRadius: radius.lg, opacity: pressed ? 0.85 : 1 }]}>
              <View style={[styles.row, { gap: 6 }]}>
                {spot && !large && width >= 340 && <Icon name="check" size={22} color={colors.onAccent} />}
                <Txt variant="bodyStrong" tabular numberOfLines={1} style={{ color: colors.onAccent, flexShrink: 1,
                  fontSize: Math.min(20, 24 / scale), lineHeight: Math.min(27, 32 / scale) }}>
                  {spot ? spot.index + 1 + '세트 완료하기' : '마치기'}
                </Txt>
              </View>
              {spot && <Txt variant="small" tabular numberOfLines={2} style={{ color: colors.onAccent,
                fontSize: Math.min(14, 17 / scale), lineHeight: Math.min(19, 23 / scale), textAlign: 'center' }}>
                {[target, spot.exercise.name].filter(Boolean).join(' · ')}
              </Txt>}
            </Pressable>
          </View>}
      </View>}
    </>;
  }

  const asked = confirmAll ? d.blocks.flat().find(e => e.id === confirmAll) : undefined;
  return <PadContext.Provider value={controls}><ScreenKeyboardAvoid>
    <ExerciseOverlay ref={overlay} {...{ scale, focused, live }} apply={applyChoice} swap={freeSwap}>
      {live && <Live draft={d} program={program} focused={focused} padOpen={!!pad} compact={compact || (mode !== 'main' && mode !== 'finish')} change={rest => {
        const { draft } = own.now();
        // Another rest than the one shown stays as it is.
        if (draft.rest?.start === d.rest?.start) edit({ ...draft, rest }, undefined, true);
      }}
        counts={counts} left={!!spot}
        finish={() => go('finish')} back={() => {
          if (pad || memoInput.current?.isFocused() || keyboard) hidePad();
          else if (mode !== 'main') go();
          else leave();
        }} />}
      {error && <Link danger text="저장하지 못했어요 · 다시 시도" run={() => live ? edit(own.now().draft) : save(false, d.source?.end)} />}
      <View style={styles.fill} pointerEvents={busy ? 'none' : 'auto'}>
        {panel()}
        {/* Keep the default-change undo clear of the live action bar. */}
        {live && focused && inList && !typing && <ToastHost bottomOffset={BAR + 2 * space.sm} />}
      </View>
      {pad && <NumberPad field={pad.field} scale={scale} record={!!recording} ready={recording?.ready} next={advance} hide={hidePad} />}
    </ExerciseOverlay>
    {detail && detailId && <SetDetails result={detail.sets.find(s => s.id === detailId)!} group={groupOf(detail, detailId)!}
      canRate={live || past} close={() => showDetail(undefined)} save={(rpe, kind) => {
        const { draft, meta } = own.now();
        edit(draft, undefined, false, undefined, updateResult(meta, detailId, rpe, kind));
        showDetail(undefined);
      }} />}
    {live && <FinishSheet visible={mode === 'finish'} draft={d} {...{ counts, busy, stale, save, large, width, height, warmups, meta, confirmed }} extra={condition}
      confirm={rows => confirmBodyweight(ids => new Set([...ids, ...rows.flatMap(row => row.ids)]))}
      close={() => { if (!busy) go(); }} exited={() => { queueCorrection(jump.current); jump.current = null; }}
      jump={issue => { jump.current = issue; go(); }}
      discard={() => { if (!busy) { go(); ask({ title: '기록을 남기지 않고 운동을 끝낼까요?', label: '기록 없이 끝내기', run: cancel }); } }} />}
    <ConfirmSheet visible={!!asked} title={(asked?.name ?? '') + ' 남은 세트를 모두 완료할까요?'}
      message={asked && bulkMessage(asked, warmups)}
      confirmLabel="모두 완료" confirmKind="primary" icon="check-circle" onConfirm={completeAll} onClose={() => askAll(undefined)} />
    <ConfirmSheet visible={!!remove} title={remove?.title ?? ''} confirmLabel={remove?.label} onConfirm={() => remove?.run()} onClose={() => ask(undefined)} />
  </ScreenKeyboardAvoid></PadContext.Provider>;
}

function bulkMessage(ex: Exercise, warmups: ReadonlySet<string>) {
  const count = ex.sets.filter(s => !s.done && !s.reps && !warmups.has(s.id)).length;
  return count ? '횟수가 비어 있는 ' + count + '세트도 완료로 표시해요.' : undefined;
}

type EditorActions = {
  details(id: string): void;
  skip(ex: Exercise, groupId: string): void;
  fill(ex: Exercise, groupId: string): void;
  draft(): Draft;
  back(): void;
  leave(): void;
  press(list: WorkoutPress[]): Promise<void> | undefined;
  flush(): void;
  correct(issue: Issue): void;
  records(node: ViewInstance): void;
  tip(id: string): void;
  nextInput(): void;
  all(id: string): void;
  toggle(id: string, header: ViewInstance | null): void;
  menu(picker: Picker, anchor: ViewInstance): void;
  choose(id: string): void;
  pick(picker: Picker): void;
  note(id: string, text: string, names: string[]): void; reveal(): void; check(id: string, was: boolean): void; addSet(id: string): void;
  value(id: string, setId: string, change: SetEdit | { done: boolean }): void;
  reuse(id: string, setId: string, values: Values): void;
};
type RowProps = {
  live: boolean; past: boolean; large: boolean; layout: Grid;
  actions: RefObject<EditorActions>; activeRow: RefObject<ViewInstance | null>;
};

const ExerciseCard = memo(function ExerciseCard({ group, source, expanded, following, previous, memos, tips, writing, scale, pad, padExercise,
  activeExercise, activeId, meta, max, program, guide, warmups, all, rest, ...row }: RowProps & {
  /** The rest that is on, for a card that is open. */
  rest?: string;
  /** The exercise whose remaining sets 모두 완료 finishes. */
  all?: string;
  warmups: ReadonlySet<string>;
  guide?: ReadonlyMap<string, string>;
  meta: ExerciseGroups[]; max?: Partial<OneRM>; program?: boolean;
  group: Exercise[]; source: Entry | null; expanded: Set<string>; following: Map<string, Following>;
  memos: ReturnType<typeof memoIndex>; tips: Tips; writing: Writing; scale: number;
  previous: ReturnType<typeof previousByExercise>; pad?: Target; padExercise?: string; activeExercise?: string; activeId?: string;
}) {
  const { colors } = useTheme();
  const turns = workingTurns(group, warmups);
  const rounds = turns.reduce((most, e) => Math.max(most, e.sets.length), 0);
  const round = row.live ? turns.reduce((first, e) => {
    const open = e.sets.findIndex(s => !s.done);
    return open < 0 ? first : Math.min(first, open);
  }, rounds) : rounds;
  return <Card style={{ paddingHorizontal: CARD_PAD, paddingVertical: 2 }}>
    {turns.length > 1 && <View style={[styles.row, { marginTop: 6, paddingHorizontal: space.xs }]}>
      <Icon name="link" size={14} color={colors.accentText} />
      <Parts tone="accent" variant="smallStrong" parts={round < rounds ? ['묶음 운동', round + 1 + '/' + rounds + '바퀴'] : ['묶음 운동']} />
    </View>}
    {group.map((ex, j) => <ExerciseRow key={ex.id} ex={ex} j={j} open={expanded.has(ex.id)} all={all === ex.id} rest={rest}
      info={meta.find(e => e.id === ex.id)} guide={guide} maximum={max && relevantMax(ex.name, max)} program={program}
      sourceLabel={sourceSlot(source, ex.id)?.[0]} following={following.get(ex.id)} previous={previous}
      writing={writing} scale={scale} lastMemo={memos.get(clean(ex.name))?.[0]?.text} tip={tips.get(clean(ex.name))?.[0]?.text}
      pad={padExercise === ex.id ? pad : undefined} activeId={activeExercise === ex.id ? activeId : undefined} {...row} />)}
  </Card>;
});

const ExerciseRow = memo(function ExerciseRow({ ex, sourceLabel, j, open, activeId, following, previous, lastMemo, tip, writing,
  scale, pad, live, past, large, layout, actions, activeRow, info, guide, maximum, program, all, rest }:
  RowProps & { all: boolean; rest?: string; guide?: ReadonlyMap<string, string>; ex: Exercise; sourceLabel?: string; j: number; open: boolean; activeId?: string; following?: Following;
    lastMemo?: string; tip?: string; writing: Writing; scale: number; info?: ExerciseGroups; maximum?: number; program?: boolean;
    previous: ReturnType<typeof previousByExercise>; pad?: Target }) {
  const { colors } = useTheme();
  const anchor = useRef<ViewInstance>(null);
  const [shown, show] = useState<ReadonlySet<string>>(() => new Set());
  const last = useMemo(() => previous(ex.name), [previous, ex.name]);
  const { original, text, names } = useMemo(() => {
    const info = sourceLabel ? exerciseInfo(sourceLabel) : { name: ex.name, note: ex.note };
    const parsed = parseAlternatives(info.name, info.note);
    if (sourceLabel && !parsed.names.length) parsed.names = parseAlternatives(info.name, ex.note).names;
    return { original: info.name, ...parsed };
  }, [sourceLabel, ex.name, ex.note]);
  const done = live ? ex.sets.reduce((n, s) => n + Number(s.done), 0) : 0;
  const picker = { id: ex.id, current: ex.name, original, names, sourceLabel, previous, done, scale, remaining: ex.sets.length - done };
  const select = () => actions.current.pick(picker);
  const toggle = () => actions.current.toggle(ex.id, anchor.current);
  const unitOf = (s: Lift) => timed(groupOf(info, s.id)) ? copy.seconds : copy.times;
  const work = info?.groups.some(g => g.kind === 'warmup') ? ex.sets.filter(s => groupOf(info, s.id)?.kind !== 'warmup') : ex.sets;
  const finished = live && !!work.length && work.every(s => s.done);
  const upcoming = live ? work.find(s => !s.done) : work[0];
  const count = live ? work.filter(s => s.done).length + '/' + work.length + '세트' : work.length + '세트';
  // Folded, one line says how far it is and what to lift, or what was lifted.
  const glance = open ? maximum == null ? [] : [copy.maxOf(maximum)]
    : past || finished ? [count, ...performance(ex.sets, s => timed(groupOf(info, s.id)) ? copy.seconds : '')]
    : [count, upcoming ? goal(upcoming, unitOf(upcoming)) : '', live ? '' : '휴식 ' + restOf(ex.sets)].filter(Boolean);
  const duration = info?.groups.some(g => timed(g));
  const showGroups = program || (info && (info.groups.length > 1 || info.groups[0]?.kind !== 'work'));
  const planId = info?.plannedExerciseId;
  const note = [planId && guide?.get(planId), text.trim()].filter(Boolean).join('\n');
  const hasLast = !past && ex.sets.some((s, k) => program && live ? s.last : previousSet(last, k));
  const column = hasLast ? layout.column : undefined;
  const heads: [string, object][] = [['세트', { width: NUMBER }], ...(column ? [['지난번', { width: column }] as [string, object]] : []), ['kg', styles.fill],
    [duration ? work.every(s => timed(groupOf(info, s.id))) ? copy.seconds : copy.times + '/' + copy.seconds : '회', styles.fill],
    ...(live || past ? [['완료', { width: CHECK }] as [string, object]] : [])];
  return <View>
    {j > 0 && <Divider />}
    <View style={[styles.row, { gap: 0 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={ex.name + (open ? ' 접기' : ' 펼치기')}
        accessibilityState={{ expanded: open }} accessibilityValue={glance.length ? { text: glance.join(' · ') } : undefined} onPress={toggle}
        style={[styles.fill, styles.row, { minHeight: 52, paddingLeft: 4, paddingVertical: 5, gap: 6 }]}>
        <View style={[styles.fill, { gap: 1 }]}>
          <Txt key={String(large)} variant={open && !large ? 'heading' : 'bodyStrong'} numberOfLines={open || large ? 3 : 2}
            style={large && { fontSize: Math.min(16, 26 / scale), lineHeight: Math.min(22, 35 / scale) }}>{ex.name}</Txt>
          {!!glance.length && <View style={[styles.row, { gap: 4 }]}>
            {finished && !open && <Icon name="check" size={14} color={colors.accentText} />}
            <Parts parts={glance} style={{ fontSize: Math.min(13, 20 / scale), lineHeight: Math.min(18, 27 / scale) }} />
          </View>}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textMuted} />
      </Pressable>
      <Pressable ref={anchor} collapsable={false} accessibilityRole="button" accessibilityLabel={ex.name + ' 메뉴'}
        style={styles.action} onPress={() => { if (anchor.current) actions.current.menu(picker, anchor.current); }}>
        <Icon name="more-vertical" size={20} color={colors.textMuted} />
      </Pressable>
    </View>
    {live && open && <ExerciseInfo key={ex.name} note={note} tip={tip} last={lastMemo} scale={scale} width={layout.inner - 24} rest={rest} />}
    {open && <View style={{ gap: 2 }}>
      <View style={[styles.row, { gap: GAP }]}>
        {heads.map(([label, size]) => <Txt key={label} variant="smallStrong" tone="muted" numberOfLines={1}
          style={[size, { textAlign: 'center', fontSize: Math.min(13, 17 / scale), lineHeight: Math.min(18, 23 / scale) }]}>{label}</Txt>)}
      </View>
      {ex.sets.map((s, k) => {
        const group = groupOf(info, s.id);
        const hidden = !!group && group.kind === 'warmup' && !shown.has(group.id) && live &&
          (!activeId || groupOf(info, activeId)?.id !== group.id);
        const head = info && group && showGroups && info.sets[k - 1]?.groupId !== group.id;
        const toggleGroup = () => {
          if (!group) return;
          const next = new Set(shown);
          if (next.has(group.id)) next.delete(group.id);
          else next.add(group.id);
          show(next);
        };
        return <Fragment key={s.id}>
          {head && <GroupHeader {...{ ex, info, group, live, following }} collapsed={hidden} toggle={toggleGroup}
            skip={() => { if (!hidden) toggleGroup(); actions.current.skip(ex, group.id); }}
            fill={() => actions.current.fill(ex, group.id)} />}
          {!hidden && <SetRow s={s} k={k} name={ex.name} id={ex.id} result={info?.sets[k]} duration={!!timed(group)} planned={program && live}
            auto={s.done ? undefined : following?.get(s.id)} last={previousSet(last, k)} field={pad?.id === s.id ? pad.field : undefined}
            here={s.id === activeId} column={column} {...{ live, past, large, layout, scale, actions, activeRow }} />}
        </Fragment>;
      })}
      <CardFoot name={ex.name} scale={scale} recent={live ? previous.recent(ex.name) : undefined}
        reveal={node => actions.current.records(node)} add={() => actions.current.addSet(ex.id)}
        swap={live || (!past && names.length) ? select : undefined} all={all ? () => actions.current.all(ex.id) : undefined} />
      {!live && !program && <Note name={ex.name} value={text} change={value => actions.current.note(ex.id, value, names)} focus={() => actions.current.reveal()} />}
      {!live && !past && <>
        <Pressable accessibilityRole="button" accessibilityLabel={ex.name + (tip ? ' 팁 수정' : ' 팁 추가')} onPress={() => actions.current.tip(ex.id)}
          style={[styles.line, { paddingHorizontal: 6 }]}>
          <Icon name="zap" size={15} color={colors.textMuted} />
          <Txt variant="small" tone="muted" numberOfLines={2} style={styles.fill}>{tip ? '팁: ' + tip : '팁 추가'}</Txt>
          <Icon name="edit-3" size={15} color={colors.textMuted} />
        </Pressable>
        <AlternativeChips name={ex.name} names={names} focus={() => actions.current.reveal()}
          change={values => actions.current.note(ex.id, text, values)} />
      </>}
    </View>}
    {(live || (past && open)) && <MemoField key={'memo/' + ex.name} id={ex.id} name={ex.name} initial={ex.memo} writing={writing}
      scale={scale} folded={!open} started={live && done > 0} />}
  </View>;
});

/** What else an open exercise can do, side by side under its sets. */
function CardFoot({ name, scale, recent, reveal, add, swap, all }: {
  name: string; scale: number; recent?: RecentSession[]; reveal: (node: ViewInstance) => void; add: () => void; swap?: () => void; all?: () => void;
}) {
  const [show, expand] = useState(false);
  const history = useRef<ViewInstance>(null);
  return <>
    <View style={[styles.wrap, { marginTop: 4, marginBottom: 4 }]}>
      <Tile text="세트 추가" scale={scale} label={name + ' 세트 추가'} run={add} />
      {recent && <Tile text="최근 기록" scale={scale} label={name + ' 최근 기록 ' + (show ? '접기' : '펼치기')} selected={show}
        run={() => { Keyboard.dismiss(); expand(!show); }} />}
      {swap && <Tile text="운동 바꾸기" scale={scale} label={name + ' 운동 바꾸기'} run={swap} />}
      {all && <Tile text="모두 완료" scale={scale} label={name + ' 모두 완료'} run={all} />}
    </View>
    {show && recent && <View ref={history} collapsable={false}
      onLayout={() => { if (history.current) reveal(history.current); }}>
      <RecentRecords rows={recent} scale={scale} />
    </View>}
  </>;
}

const SetRow = memo(function SetRow({ id, name, k, s, auto, last: recent, field, here, column, live, past, large, layout, scale, actions,
  activeRow, result, duration, planned }:
  RowProps & { id: string; name: string; k: number; s: Lift; here: boolean; auto?: AutoFields; last?: PreviousSet; field?: Field;
    result?: SetResult; duration?: boolean; planned?: boolean; scale: number;
    /** Width of the 지난번 column, or none when there is nothing to show or no room for it. */
    column?: number }) {
  const { colors } = useTheme();
  const label = name + ' ' + (k + 1) + '세트';
  const choose = () => { if (live && !s.done && !here) actions.current.choose(s.id); };
  const unit = duration ? copy.seconds : copy.times;
  const last = planned ? s.last && [s.last.kg, s.last.reps] : recent;
  // Only a set that was, or last time was, done without weight says so. Otherwise the empty field asks for one.
  const noWeight = past || s.done || (last && !last[0]) ? copy.bodyOnly : '무게';
  // The fields already show these numbers.
  const repeated = last && last[0] === s.kg && last[1] === s.reps;
  const apply = last && !past && !s.done && !repeated ? {
    accessibilityRole: 'button' as const, accessibilityLabel: label + ' 지난번 ' + weight(last[0]) + ' × ' + (last[1] || '–') + unit + ' 적용',
    onPress: () => actions.current.reuse(id, s.id, { kg: last[0], reps: last[1] }),
  } : undefined;
  // Outlined like the other small keys: a press fills these numbers in.
  const chip = { borderWidth: 1, borderColor: colors.accent, borderRadius: radius.md, backgroundColor: colors.surface,
    minHeight: 32, paddingHorizontal: 10, justifyContent: 'center' as const };
  const small = { fontSize: Math.min(13, 21 / scale), lineHeight: Math.min(18, 28 / scale) };
  const input = (kind: 'kg' | 'reps') => <View ref={field === kind ? activeRow : undefined} collapsable={false} style={styles.fill}>
    <NumberInput id={s.id} field={kind} live={live} here={here} size={column ? layout.narrow : layout.size}
      label={label + (kind === 'kg' ? ' 무게 kg' : duration ? ' ' + copy.seconds : ' 횟수')}
      empty={kind === 'kg' ? noWeight : live && !s.done ? duration ? copy.seconds : '횟수' : undefined}
      value={s[kind]} focus={choose} active={field === kind} muted={!!auto?.[kind]}
      readOnly={!past && s.done && field !== kind && !(kind === 'reps' && !s.reps)}
      change={text => actions.current.value(id, s.id, { field: kind, value: text })} />
  </View>;
  return <View ref={here && !field ? activeRow : undefined} collapsable={false}
    style={{ paddingVertical: 2, backgroundColor: here ? colors.accentSoft : colors.surface, borderRadius: radius.md }}>
    {here && <View style={{ position: 'absolute', left: 0, top: 7, bottom: 7, width: 3,
      borderRadius: radius.pill, backgroundColor: colors.accent }} />}
    <View style={[styles.row, { gap: GAP }]}>
      <Pressable disabled={!result && (!live || s.done)} accessibilityRole={live || result ? 'button' : undefined}
        accessibilityState={live ? { selected: here } : undefined}
        accessibilityLabel={live && !s.done ? label + ' 선택' : name + ' ' + copy.setDetails(k + 1)}
        hitSlop={{ left: CARD_PAD + 6 }}
        onLongPress={result ? () => actions.current.details(s.id) : undefined}
        onPress={live && !s.done ? choose : () => actions.current.details(s.id)} style={[styles.action, { width: NUMBER, minWidth: NUMBER, paddingHorizontal: 0 }]}>
        <Txt variant="bodyStrong" tabular numberOfLines={1} tone={here ? 'accent' : 'muted'}
          style={{ fontSize: Math.min(16, 25 / scale), lineHeight: Math.min(22, 34 / scale) }}>{k + 1}</Txt>
        {result?.actualRpe != null && <Txt variant="smallStrong" tabular tone="accent" numberOfLines={1}
          style={{ fontSize: Math.min(12, 15 / scale), lineHeight: Math.min(16, 20 / scale) }}>{'@' + result.actualRpe}</Txt>}
        {result && (live ? s.done && result.actualRpe == null : !past) && <Icon name="chevron-down" size={12} color={colors.textMuted} />}
      </Pressable>
      {!!column && <Pressable disabled={!apply} {...apply} onPointerDown={apply && keepFocus}
        style={({ pressed }) => ({ width: column, minHeight: 48, justifyContent: 'center', paddingRight: 4, opacity: pressed ? 0.6 : 1 })}>
        <View style={apply && [chip, { paddingHorizontal: 0 }]}>
          <Txt variant={apply ? 'smallStrong' : 'small'} tone={apply ? 'accent' : 'muted'} tabular numberOfLines={2}
            accessibilityLabel={apply ? undefined : last ? '지난번 ' + weight(last[0]) + ' × ' + (last[1] || '–') + unit : '지난번 기록 없음'}
            style={{ textAlign: 'center' }}>{last ? (last[0] || copy.bodyOnly) + '\u200b×' + (last[1] || '–') + (duration ? copy.seconds : '') : '–'}</Txt>
        </View>
      </Pressable>}
      {input('kg')}
      {input('reps')}
      {(live || past) && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: s.done }}
        accessibilityLabel={label + ' 완료'} onPointerDown={keepFocus} style={[styles.action, { width: CHECK, paddingHorizontal: 0 }]}
        onPress={() => live ? actions.current.check(s.id, s.done) : actions.current.value(id, s.id, { done: !s.done })}>
        {({ pressed }) => <View style={{ width: 52, height: 42, borderRadius: radius.md, borderWidth: s.done ? 0 : here ? 2 : 1.5,
          alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1, borderColor: here ? colors.accent : colors.control,
          backgroundColor: s.done ? colors.accentSoft : colors.surface }}>
          {s.done ? <Icon name="check" size={26} color={colors.accentText} />
            : here && <Txt variant="smallStrong" tone="accent" numberOfLines={1} style={{ fontSize: Math.min(14, 21 / scale), lineHeight: Math.min(19, 28 / scale) }}>완료</Txt>}
        </View>}
      </Pressable>}
      {/* A finished set opens its kind and RPE wherever its numbers are pressed. */}
      {live && s.done && !!result && !!s.reps && !field && <Pressable accessible={false} aria-hidden tabIndex={-1} onPress={() => actions.current.details(s.id)}
        style={{ position: 'absolute', left: NUMBER + GAP, right: CHECK + GAP, top: 0, bottom: 0 }} />}
    </View>
    {!column && !past && last && !repeated && <Pressable disabled={!apply} {...apply} onPointerDown={apply && keepFocus}
      style={({ pressed }) => [styles.row, { justifyContent: 'center', minHeight: apply ? 48 : 0, opacity: pressed ? 0.6 : 1 }]}>
      <View style={apply && chip}>
        <Txt variant={apply ? 'smallStrong' : 'small'} tone={apply ? 'accent' : 'muted'} tabular style={[small, { flexShrink: 1 }]}>
          {'지난번 ' + (last[0] || copy.bodyOnly) + '×' + (last[1] || '–') + (duration ? copy.seconds : '')}
        </Txt>
      </View>
    </Pressable>}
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
    <NumberInput label="휴식 시간(초)" id="" field="seconds" active={active} value={seconds} change={type} />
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
