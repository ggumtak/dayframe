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
import { equalData } from '../../../../../packages/shared/dayChanges';
import type { Tips } from '../../../../../packages/shared/workoutWriting';
import type { ExerciseGroups, OneRM, SetResult } from '../../../../../packages/shared/workoutProgram';

import { Action, Input, Link, Note, Option, Panel, Parts, revealInput, SortPanel, styles, Tile, useNewest } from './Controls';
import { AddExercise } from './AddExercise';
import { AlternativeChips, type Picker, SwapNotice } from './AlternativesPicker';
import { changeDefault, parseAlternatives, perform, promotable, promoteChoice, sourceSlot, validAlternative, writeAlternatives } from './alternatives';
import { ExerciseOverlay, type MenuItem, type OverlayHandle } from './ExerciseOverlay';
import { ExerciseInfo, MemoField, MemoHistory, RecentRecords, type SaveTip, TipEditor, type Writing } from './ExerciseWriting';
import type { WritingJournal } from './memoDraft';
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
  exerciseInfo, type Lift, lift, mark, point, regroup, replaceExercise, undoRemaining, type Values, weight,
} from './model';
import { memoIndex, previousByExercise, previousSet, type PreviousSet, type RecentSession, recentSessions } from './previous';
import { knownPlans, newExercise, type NewExercise, type Plan, restOf } from './register';
import { copy } from './program/copy';
import {
  backoffHint, groupOf, prescribedSwap, reconcile, relevantMax, sameGroup, skipWarmup, supportsGroups, timed, timeSets, updateResult,
} from './program/live';
import { GroupHeader, SetDetails } from './program/SetControls';
import type { ProgramView } from './program/view';
import type { Preferred, Where } from './program/runningBooks';
import { changed, createDraft, type Edited, type Held, hold } from './runningDraft';

type Mode = 'main' | 'sort' | 'members' | 'sets' | 'group' | 'add' | 'swap' | 'rest' | 'removeSet' | 'finish' | 'memos' | 'tip';
/** `at`: when it was asked for, 0 for 마지막 세트 시간에 마치기. */
export type Commit = (value: Held, update: boolean, at: number, where: Where) => Promise<void>;
const byId = (v: { id: string }) => v.id;
/** One recorded exercise, written like 최근 기록: 42.5×8, 42.5×7. A skipped set is a dash. */
const performance = (sets: Lift[], unit: (s: Lift) => string) => sets.map(s =>
  s.done ? (s.kg || copy.bodyOnly) + '×' + (s.reps || '–') + unit(s) : '–');
/** What to lift, or nothing while the set is still empty. */
const goal = (s: Lift, unit: string) => [s.kg && weight(s.kg), s.reps && s.reps + unit].filter(Boolean).join(' × ');
const summary = (s: Lift) => weight(s.kg) + ' · ' + (s.reps || '–') + '회';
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
  return <Pressable accessibilityRole="button" accessibilityLabel={'되돌리기, ' + what} accessibilityState={{ disabled: !!disabled }}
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

/** What is done with the whole of a routine or record as it is saved now. `remove` closes the editor once it is gone, and says whether it is. */
export type Manage = { saved: Entry; name: string; copy?: () => void; remove: () => Promise<boolean>; resumed?: boolean };

export function Editor({ initial, running, focused, logs, plans, tips, persistTip, journal, commit, close, retry, onRoutineEdit, links,
  unfinished, onNewExercise, details, view, program, openWeeks, guide, today, condition, top, manage }: {
  /** At the end of the page. */
  manage?: Manage;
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
  /** The running workout, which is saved as it changes. Without it a draft of its own is edited, from `initial` and `details`. */
  running?: Edited;
  initial: Draft; focused: boolean; logs: Entry[]; plans: Entry[];
  tips: Tips; persistTip: SaveTip; journal: WritingJournal;
  commit: Commit; close: (where?: Where) => Promise<void>;
  /** For a running workout: saves again what could not be saved, and reads again what could not be read. */
  retry?: () => void;
}) {
  const live = !!running;
  const [own] = useState<Edited>(() => running ?? createDraft(hold(initial, details, false, links), journal.history));
  const held = useSyncExternalStore(own.subscribe, own.shown, own.shown);
  // As it is drawn. A handler takes it from `own.shown()` instead: a tap before it may not be drawn yet, and counts as well.
  const { draft: d, following, counts, meta, warmups, ending, failed, closed } = held;
  const busy = ending || !!closed;
  /** Each tap asks this first. If not, something else was newer than what it was made on: that is seen now, and the tap is dropped. */
  const fresh = own.fresh;
  /** What asks with a number or a name in it does only what it showed. */
  const asShown = (drawn = held) => fresh() && own.shown().draft === drawn.draft && own.shown().meta === drawn.meta;
  const find = (id: string) => own.shown().draft.blocks.flat().find(e => e.id === id);
  const withSet = (id: string) => own.shown().draft.blocks.flat().find(e => e.sets.some(s => s.id === id));
  const [detailId, showDetail] = useState<string>();
  const detail = detailId && meta.find(ex => ex.sets.some(s => s.id === detailId));
  const [mode, modeTo] = useState<Mode>(unfinished ? 'add' : 'main');
  const [adding, type, addingNow] = useNewest<NewExercise>(unfinished ?? { name: '' });
  /** Added since 운동 추가 opened. */
  const [added, setAdded, addedNow] = useNewest<string[]>([]);
  const actions = useRef<EditorActions>(null!);
  const overlay = useRef<OverlayHandle>(null);
  const [target, select] = useState('');
  const [query, typeName, queryNow] = useNewest('');
  const [reuseSwap, setReuseSwap, reuseNow] = useNewest(false);
  const [expanded, expand] = useState(() => {
    const exercises = d.blocks.flat();
    if (!live) return new Set(exercises.length <= 3 ? exercises.map(byId) : []);
    const active = current(d, warmups);
    return new Set(active ? [active.exercise.id] : []);
  });
  const [first] = useState(held);
  /** The page was begun from another version than the one that is saved. */
  const newer = !!manage && !equalData(manage.saved, first.draft.source);
  const edited = newer || !!manage?.resumed || d.name !== first.draft.name || d.blocks !== first.draft.blocks || meta !== first.meta;
  const [remove, ask] = useState<{ title: string; message?: string; label?: string; run: () => void }>();
  const [confirmAll, askAll] = useState(false);
  const [bulk, setBulk, bulkNow] = useNewest<BulkUndo | undefined>(undefined);
  /** The numbers a press on 지난번 replaced, until anything else changes. */
  const [reused, setReused, reusedNow] = useNewest<{ before: Exercise[][]; after: Exercise[][]; following: Map<string, Following> } | undefined>(undefined);
  const undoReuse = reused?.after === d.blocks ? reused : undefined;
  /** Finished sets without a weight that the user said were 맨몸. */
  const [confirmed, confirmBodyweight] = useState<ReadonlySet<string>>(() => new Set());
  const { height, width, fontScale } = useWindowDimensions();
  const [line, measure] = useState(20);
  const scale = Math.max(fontScale, line / 20);
  const large = width / scale < 306;
  const layout = useMemo(() => grid(width, scale, live || !!initial.start), [width, scale, live, initial.start]);
  const { target: pad, open: showPad, controls, aim } = useNumberPad(({ id, field }) => field === 'seconds' ? undefined : {
    read: () => withSet(id)?.sets.find(s => s.id === id)?.[field] ?? '', write: value => actions.current.value(id, { field, value }),
  });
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
  const memoInput = useRef<TextInputInstance>(null);
  const writing = useMemo<Writing>(() => ({
    attach: node => { memoInput.current = node; setMemoActive(!!node); },
    begin: () => { memoInput.current?.blur(); showPad(undefined); },
    reveal: () => actions.current.reveal(),
    records: node => actions.current.records(node),
    flush: () => { void own.save(); },
    buffer: own.memos,
  }), [own, showPad]);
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
    if (aim() || memoInput.current) hidePad();
    opening.current = expanded.has(id) ? null : header;
    expand(ids => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function go(next: Mode = 'main', id?: string) {
    if (next !== 'main' && !fresh()) return;
    hidePad();
    // Free search can find old names beyond the hint window. Build that
    // separate list only on demand, never during a render or on each key.
    if (next === 'swap') {
      if (historyNames.current?.logs !== logs) historyNames.current = { logs, names: exerciseNames(logs) };
      suggest([...new Set([...own.shown().draft.blocks.flat().map(e => e.name), ...historyNames.current.names, ...exerciseNames(plans), ...common])]);
    }
    if (mode === 'tip' && exercise) void journal.tip(exercise.name, null).catch(own.fail);
    if (id) select(id);
    if (next === 'finish') setStale(clocks(own.shown().draft).stale);
    const [first, ...others] = addedNow.current;
    if (mode === 'add' && first) {
      // One new exercise opens for its numbers. After several, the list reads better folded.
      if (!others.length) expand(ids => new Set(ids).add(first));
      // A running workout stays on its current set.
      if (!live) {
        if (appendFrame.current !== undefined) cancelAnimationFrame(appendFrame.current);
        appendFrame.current = requestAnimationFrame(() => scroll.current?.scrollToEnd());
      }
    }
    if (next === 'add') setAdded([]);
    modeTo(next);
  }
  /** False if it was not taken. */
  function edit(next: Draft, nextFollowing?: Map<string, Following>, valueOnly = false, preferred?: Preferred, changes?: ExerciseGroups[]) {
    if (!fresh()) return false;
    const { draft: d, following, meta, warmups, noted } = own.shown();
    nextFollowing ??= following;
    if (noted && !valueOnly && !supportsGroups(next)) {
      showToast(copy.limit, { tone: 'error' });
      return false;
    }
    const groups = changes ?? (noted && !valueOnly && next.blocks !== d.blocks ? reconcile(next, meta) : meta);
    const saved = own.update(now => changed(now, next, nextFollowing, groups), preferred);
    if (!live) onRoutineEdit?.(next, groups, nextFollowing);
    else if (!valueOnly) {
      const nextSpot = current(next, own.shown().warmups);
      if (nextSpot && nextSpot.set.id !== current(d, warmups)?.set.id) expand(new Set([nextSpot.exercise.id]));
    }
    if (preferred) void saved.catch(() => showToast('기본 운동을 저장하지 못했어요.', { tone: 'error' }));
    return true;
  }
  /** What a program prescribes keeps its unit after a swap. An exercise added by hand takes that of the new one. */
  function swapUnits(next: Draft, id: string, name: string) {
    const { draft: d, meta, noted } = own.shown();
    const groups = program && noted && reconcile(next, meta);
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
  function switchExercise(ex: Exercise, name: string, reuse: boolean, preferred?: Preferred) {
    if (!fresh()) return;
    const { draft: d, following, meta, warmups } = own.shown();
    const swapped = perform(writing.buffer.apply(d), ex, name, previous, reuse);
    const prior = program && meta.find(e => e.id === ex.id);
    const next = prior && prior.plannedExerciseId ? prescribedSwap(swapped, prior) : swapped;
    const first = ex.sets.find(s => !s.done);
    if (ex.name === name || !first) {
      if (preferred) edit(d, following, true, preferred);
      return;
    }
    const moved = next.blocks.flat().find(e => e.sets.some(s => s.id === first.id));
    if (!moved) return;
    if (confirmed.size) confirmBodyweight(ids => new Set([...ids].filter(id => !moved.sets.some(s => s.id === id))));
    const auto = new Map(following);
    auto.delete(ex.id);
    const suggested = initialFollowing({ ...next, blocks: [[moved]] }, true).get(moved.id);
    if (suggested) auto.set(moved.id, suggested);
    if (moved.id !== ex.id) {
      expand(ids => new Set([...ids].filter(id => id !== ex.id)).add(moved.id));
      if (live && current(d, warmups)?.set.id === first.id) requestJump(n => n + 1);
    }
    edit(next, auto, false, preferred, swapUnits(next, moved.id, name));
  }
  function applyChoice(picker: Picker, name: string, save: boolean, reuse: boolean) {
    if (!fresh()) return;
    const ex = find(picker.id);
    if (!ex || ex.name !== picker.current) return;
    if (!live) {
      if (promotable(ex, name)) replace({ ...ex, ...promoteChoice(ex, name) });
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
    switchExercise(local, name, reuse, save && source ? routine => changeDefault(routine, ex.id, name) : undefined);
  }
  function blocks(change: (now: Exercise[][]) => Exercise[][]) {
    const { draft: d } = own.shown(), next = change(d.blocks);
    if (next === d.blocks) return;
    if (bulkNow.current) setBulk(undefined);
    edit(changeBlocks(d, next));
  }
  function replace(ex: Exercise) { blocks(now => replaceExercise(now, ex)); }
  function updateSets(ex: Exercise, result: { sets: Lift[]; following?: Following }) {
    // Value edits and appends preserve IDs, the rest timer and selection.
    const { draft: d, following } = own.shown();
    const auto = result.following;
    const next = auto && auto !== following.get(ex.id) ? new Map(following).set(ex.id, auto) : following;
    edit({ ...d, blocks: replaceExercise(d.blocks, { ...ex, sets: result.sets }) }, next, ex.sets.length === result.sets.length);
  }
  function check(id: string) {
    const { draft: d, warmups } = own.shown(), ex = past && withSet(id);
    if (ex) return updateSets(ex, { sets: ex.sets.map(s => s.id === id ? { ...s, done: !s.done } : s) });
    const next = mark(d, id, Date.now(), warmups);
    if (!edit(next)) return;
    setBulk(undefined);
    if (next !== d && next.undo?.id === id) haptic.tap();
    hidePad();
  }
  function completeAll() {
    const result = asShown() && completeRemaining(d, Date.now(), warmups);
    if (result && edit(result.next)) setBulk(result.before);
  }
  /** 되돌리기 beside the big key: whatever came last. */
  function undo() {
    const { draft: d } = own.shown(), bulk = bulkNow.current;
    if (reusedNow.current?.after === d.blocks) restoreReused();
    else if (bulk) { if (edit(undoRemaining(d, bulk))) setBulk(undefined); }
    else if (d.undo) check(d.undo.id);
  }
  function reuse(ex: Exercise, setId: string, values: Values) {
    const { draft: d, following, meta } = own.shown();
    const result = reuseValues(ex.sets, following.get(ex.id), setId, values, sameGroup(meta, ex.id, setId));
    const after = replaceExercise(d.blocks, { ...ex, sets: result.sets });
    if (!edit({ ...d, blocks: after }, result.following ? new Map(following).set(ex.id, result.following) : following, true)) return;
    setReused({ before: d.blocks, after, following });
    // Both numbers are in, and 되돌리기 is on the bar the pad covers.
    hidePad();
  }
  function restoreReused() {
    const { draft: d } = own.shown(), reused = reusedNow.current;
    if (reused?.after === d.blocks) edit({ ...d, blocks: reused.before }, reused.following, true);
  }
  // A second press this soon is the same press, and must not finish the next set as well. Android times the touch
  // itself, so a busy screen never makes two presses look closer than they were.
  const recorded = useRef({ touch: 0, wall: 0 });
  function sameRecordPress(touch: number) {
    const wall = Date.now(), last = recorded.current;
    const since = touch && last.touch ? touch - last.touch : wall - last.wall;
    if (since >= 0 && since < 400) return true;
    recorded.current = { touch, wall };
    return false;
  }
  const recording = live && pad ? recordTarget(d.blocks, pad) : undefined;
  function nextInput() {
    const pad = aim(), { draft: d, meta, warmups } = own.shown();
    if (!pad) return;
    const recording = live && recordTarget(d.blocks, pad);
    if (recording) {
      if (recording.ready && !sameRecordPress(0)) check(recording.id);
      return;
    }
    if (live && pad.field === 'kg' && d.blocks.some(g => g.some(e => e.sets.some(s => s.done && s.id === pad.id)))) {
      const id = nextUnweighted(d.blocks, meta, pad.id, confirmed);
      return id ? showPad({ id, field: 'kg' }) : hidePad();
    }
    const next = nextField(d.blocks, pad, past, warmups);
    if (!next) return hidePad();
    if (next.id !== pad.id) {
      if (live) edit({ ...d, selected: point(d.selected, next.id) });
      if (!live || next.id === current(d, warmups)?.set.id) {
        const ex = withSet(next.id);
        if (ex) expand(ids => ids.has(ex.id) ? ids : new Set(ids).add(ex.id));
      }
    }
    showPad(next);
  }
  function save(update = false, last = false) {
    const at = last ? 0 : Date.now();
    if (live ? asShown() : fresh()) void own.end((value, where) => commit(value, update, at, where)).catch(() => { if (live) modeTo('main'); });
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
    if (busy || !focused || mode !== 'main') return;
    const { draft: d, following } = own.shown(), ex = find(issue.exerciseId);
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
  function cancel(then?: () => void) {
    if (fresh()) void own.end((_value, where) => close(where)).then(then, () => { /* It says so. */ });
  }
  // Until the storage has answered nothing else is done with the page, and Back does not leave it.
  const removing = useRef(false);
  function drop(remove: Manage['remove']) {
    if (!fresh()) return;
    let gone = false;
    removing.current = true;
    void own.end(async () => {
      gone = await remove();
      if (!gone) void own.update(now => ({ ...now, ending: false }));
    }).catch(() => { /* It says so. */ }).finally(() => { removing.current = gone; });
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
      if (removing.current) return true;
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
    const ex = find(id);
    if (!ex) return;
    const last = live ? previousSet(previous(ex.name), ex.sets.length) : undefined;
    const set = { ...lift(ex.sets[ex.sets.length - 1], last), done: past };
    updateSets(ex, { sets: [...ex.sets, set], following: past ? undefined : addedSet(own.shown().following.get(ex.id), set) });
  }
  function freeSwap(picker: Picker) {
    typeName(picker.current);
    setReuseSwap(false);
    go('swap', picker.id);
  }
  function swap(name = queryNow.current) {
    const exercise = find(target), { draft: d, following } = own.shown();
    if (!name.trim() || !exercise || !fresh()) return;
    if (live) switchExercise(exercise, name.trim(), reuseNow.current);
    else {
      const next = changeBlocks(d, replaceExercise(d.blocks, { ...exercise, name: name.trim() }));
      edit(next, following, false, undefined, swapUnits(next, exercise.id, name));
    }
    go();
  }
  function typeNew(next: NewExercise) {
    type(next);
    onNewExercise?.(next);
  }
  function register(name: string, plan: Plan) {
    if (!fresh()) return false;
    const { draft: d, following, meta, noted } = own.shown();
    const made = newExercise(name, live ? plan : { ...plan, last: undefined });
    const next = changeBlocks(d, [...d.blocks, [made.exercise]]);
    if (noted && !supportsGroups(next)) {
      showToast(copy.limit, { tone: 'error' });
      return false;
    }
    const groups = noted ? timeSets(reconcile(next, meta), made.exercise.id, plan.seconds) : undefined;
    edit(next, past ? following : new Map(following).set(made.exercise.id, made.following), false, undefined, groups);
    setAdded([...addedNow.current, made.exercise.id]);
    return true;
  }

  // Stable dispatch to the last committed render. A memoized sibling must
  // never write an old copy of the draft over a more recent set edit.
  const advance = useCallback(() => actions.current.nextInput(), []);
  useLayoutEffect(() => {
    actions.current = {
      draft: () => own.shown().draft, back: () => go(), leave,
      toggle, reveal, check, addSet, nextInput, correct,
      // The pad may be open on a set that is about to be done: its next digit would change that set.
      all: () => { hidePad(); askAll(true); },
      details: id => { hidePad(); showDetail(id); },
      skip: (id, groupId) => {
        hidePad();
        const { draft: d, following, meta } = own.shown(), ex = find(id);
        if (ex) edit({ ...d, selected: point(d.selected, null) }, following, false, undefined, skipWarmup(meta, ex, groupId));
      },
      fill: (id, groupId) => {
        const { meta, following } = own.shown(), ex = find(id), info = meta.find(entry => entry.id === id);
        const hint = ex && info && backoffHint(ex, info, groupId, following.get(id));
        if (hint) updateSets(ex, hint.fill());
      },
      records: node => revealBelow(node, large ? 164 : 128, 56),
      tip: id => go('tip', id),
      pick: picker => { hidePad(); overlay.current?.pick(picker); },
      menu: (picker, anchor) => {
        const ex = find(picker.id), drawn = own.shown(), { draft: d, meta } = drawn;
        const members = ex && d.blocks.find(g => g.includes(ex));
        if (!ex || !members) return;
        const times = ex.sets.map(s => s.seconds);
        const min = times.reduce((a, b) => Math.min(a, b), times[0] ?? 0);
        const max = times.reduce((a, b) => Math.max(a, b), 0);
        const items: MenuItem[] = [
          { icon: 'repeat', label: '운동 바꾸기', run: () => past ? freeSwap(picker) : actions.current.pick(picker) },
          { icon: 'clock', label: '휴식 타이머', detail: (min === max ? min : min + '–' + max) + '초', run: () => go('rest', ex.id) },
        ];
        // The question it asks is about the exercise of the big key.
        if (live && current(d, drawn.warmups)?.exercise.id === ex.id) items.push({ icon: 'check-circle', label: '모두 완료', run: () => actions.current.all() });
        const records: MenuItem[] = [{ icon: 'book-open', label: '지난 메모', run: () => go('memos', ex.id) }];
        if (openWeeks) records.unshift({ icon: 'bar-chart-2', label: copy.four,
          run: () => openWeeks(ex.name, meta.find(m => m.id === ex.id)?.plannedExerciseId) });
        if (!program) records.push({ icon: 'zap', label: tips.get(clean(ex.name))?.[0]?.text ? '팁 수정' : '팁 추가', run: () => go('tip', ex.id) });
        items.push({ icon: 'book-open', divider: true, label: program ? '흐름 · 메모' : '흐름 · 메모 · 팁', items: records });
        if (ex.sets.length > 1) items.push({ icon: 'list', label: '세트 정리', items: [
          { icon: 'move', label: '세트 순서', run: () => go('sets', ex.id) },
          { icon: 'minus-circle', label: '세트 삭제', danger: true, run: () => go('removeSet', ex.id) },
        ] });
        const turns = roundMembers(members);
        const grouped = turns.length > 1;
        const group: MenuItem[] = [];
        if (d.blocks.length > 1) group.push({ icon: 'link', label: grouped ? '묶음 운동에 추가' : '묶음 운동 만들기',
          run: () => go('group', ex.id) });
        if (grouped) group.push(
          { icon: 'move', label: '묶음 운동 순서', run: () => go('members', ex.id) },
          { icon: 'minus', label: '이 운동만 빼기', run: () => { hidePad(); blocks(now => regroup(now, ex.id)); } },
        );
        if (turns.length > 2) group.push({ icon: 'layers', label: '묶음 운동 풀기', run: () => {
          hidePad();
          blocks(now => now.flatMap(g => g.some(e => e.id === ex.id) ? roundMembers(g).map(e => e.parts ?? [e]) : [g]));
        } });
        if (grouped) items.push({ icon: 'link', label: '묶음 운동', items: group });
        else items.push(...group);
        items.push({ icon: 'trash-2', divider: true, label: '운동 삭제', danger: true, run: () => {
          hidePad();
          ask({ title: ex.name + ' 운동을 삭제할까요?', run: () => {
            if (asShown(drawn)) blocks(now => now.map(g => g.filter(e => e !== ex)).filter(g => g.length));
          } });
        } });
        overlay.current?.menu(anchor, items);
      },
      choose: id => {
        const { draft: d, warmups } = own.shown(), set = withSet(id)?.sets.find(s => s.id === id);
        if (set && !set.done && current(d, warmups)?.set.id !== id) edit({ ...d, selected: point(d.selected, id) });
        return !!set && !set.done;
      },
      note: (id, change) => {
        const ex = find(id);
        if (!ex) return;
        const now = parseAlternatives(ex.name, ex.note), { text, names } = { ...now, ...change(now) };
        replace({ ...ex, note: writeAlternatives(ex.name, text, names) });
      },
      reuse: (setId, values) => {
        const ex = withSet(setId);
        if (ex && !past && !ex.sets.some(s => s.id === setId && s.done)) reuse(ex, setId, values);
      },
      value: (setId, change) => {
        const ex = withSet(setId), pad = aim(), { following, meta, noted } = own.shown();
        if (!ex) return;
        const { id } = ex;
        if (noted) {
          const duration = timed(groupOf(meta.find(row => row.id === id), setId));
          if ((change.field === 'reps' && (change.value.length > 9 || (duration && +change.value > 86400))) ||
            (change.field === 'kg' && change.value.length > 16)) return;
        }
        if (past) {
          updateSets(ex, { sets: ex.sets.map(s => s.id === setId ? { ...s, [change.field]: change.value } : s) });
        } else if (live && change.field !== 'seconds' && pad?.id === setId &&
          pad.field === change.field && ex.sets.some(s => s.id === setId && s.done)) {
          // Correct a checked omission in place. Do not toggle the check,
          // restart rest, or carry this correction into later sets.
          updateSets(ex, { sets: ex.sets.map(s => s.id === setId ? { ...s, [change.field]: change.value } : s) });
        } else {
          updateSets(ex, carry(ex.sets, following.get(id), setId, change, sameGroup(meta, id, setId)));
        }
      },
    };
  });

  const valid = !!d.name.trim() && !!d.blocks.length;
  function panel() {
    if (mode === 'memos' && exercise) return <MemoHistory name={exercise.name} lines={memos.get(clean(exercise.name))} close={() => go()} />;
    if (mode === 'tip' && exercise) return <TipEditor name={exercise.name} tips={tips.get(clean(exercise.name))}
      journal={journal} save={persistTip} close={() => go()} />;
    if (mode === 'sort') return <SortPanel title="운동 순서" items={d.blocks} keyOf={g => g[0].id} change={blocks}
      describe={g => {
        const members = roundMembers(g);
        return (members.length > 1 ? '묶음 운동 · ' : '') +
          members.map(e => e.parts?.map(p => p.name).join(' → ') ?? e.name).join(' + ');
      }} close={() => go()} />;
    if (mode === 'members' && group && exercise) return <SortPanel title="묶음 운동 순서" items={roundMembers(group)} keyOf={byId}
      describe={e => e.parts?.map(p => p.name).join(' → ') ?? e.name}
      change={order => blocks(now => now.map(g => g.some(e => e.id === exercise.id) ? order(roundMembers(g)).flatMap(e => e.parts ?? [e]) : g))} close={() => go()} />;
    if (mode === 'sets' && exercise) return <SortPanel title="세트 순서" items={exercise.sets} keyOf={byId}
      describe={(s, i) => (i + 1) + '세트 · ' + summary(s) + ' · ' + s.seconds + '초' + (s.done ? ' · 완료' : '')}
      change={order => {
        const ex = find(exercise.id);
        if (ex) replace({ ...ex, sets: order(ex.sets) });
      }} close={() => go()} />;
    if (mode === 'add') {
      const here = d.blocks.flat(), latest = here.findLast(e => added.includes(e.id));
      return <AddExercise value={adding} read={() => addingNow.current} change={typeNew} add={register} latest={latest} here={here} recent={sessions} {...{ logs, plans, view, program, large }}
        undo={() => {
          const { draft: d } = own.shown(), ids = addedNow.current, last = d.blocks.flat().findLast(e => ids.includes(e.id));
          edit(changeBlocks(d, d.blocks.filter(g => g[0] !== last)));
          setAdded(ids.filter(id => id !== last?.id));
        }} resting={pad?.field === 'seconds'} close={() => go()} />;
    }
    if (mode === 'swap') {
      const swapping = live && exercise;
      const remaining = swapping ? exercise.sets.filter(s => !s.done).length : 0;
      const pickName = (value: string) => { typeName(value); setReuseSwap(false); };
      return <Panel title="운동 바꾸기" close={() => go()}>
        <Input auto label="운동 이름" value={query} change={pickName} />
        {swapping && !!query.trim() && query.trim() !== swapping.name && <SwapNotice done={swapping.sets.length - remaining}
          scale={scale} remaining={remaining} prior={previous(query)} reuse={reuseSwap} toggle={() => setReuseSwap(!reuseNow.current)} />}
        <Button disabled={!query.trim() || (!!swapping && (!remaining || swapping.name === query.trim()))}
          label="운동 바꾸기" onPress={() => swap()} />
        {suggestions.filter(n => query === exercise?.name || clean(n).includes(clean(query))).slice(0, 18).map(n =>
          <Pressable key={n} accessibilityLabel={n} accessibilityRole="button" style={styles.line}
            onPress={() => swapping ? pickName(n) : swap(n)}><Txt>{n}</Txt></Pressable>)}
      </Panel>;
    }
    if (mode === 'group' && group && exercise) return <Panel title="묶음 운동 만들기" close={() => go()}>
      {d.blocks.filter(g => g !== group).flatMap(g => roundMembers(group).length === 1 ? [g] : roundMembers(g).map(e => [e])).map(g =>
        <Option key={g[0].id} label={g.map(e => e.name).join(' + ')} run={() => {
          blocks(now => roundMembers(group).length === 1 ? regroup(now, exercise.id, g[0].id)
            : regroup(now, g[0].id, exercise.id));
          go();
        }} />)}
    </Panel>;
    if (mode === 'rest' && exercise) return <RestPanel exercise={exercise} large={large} past={past} active={pad?.field === 'seconds'}
      hide={hidePad}
      apply={(seconds, id) => {
        const ex = find(exercise.id);
        if (!ex) return;
        const auto = own.shown().following.get(ex.id), { sets } = ex;
        if (past) updateSets(ex, { sets: sets.map(s => !id || s.id === id ? { ...s, seconds } : s) });
        else updateSets(ex, id ? carry(sets, auto, id, { field: 'seconds', value: seconds })
          : applyRestToAll(sets, auto, seconds));
        go();
      }} close={() => go()} />;
    if (mode === 'removeSet' && exercise) return <Panel title="세트 삭제" close={() => go()}>
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={summary(s)} detailBelow={large}
        onPress={() => ask({ title: (i + 1) + '세트를 삭제할까요?', run: () => {
          if (!asShown()) return;
          replace({ ...exercise, sets: exercise.sets.filter(row => row !== s) });
          go();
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
        left={<Action label="취소" icon="x" run={() => cancel()} />}
        right={<View style={styles.row}>
          {d.blocks.length > 1 && <Action icon="move" label="운동 순서" run={() => go('sort')} />}
          <Button style={{ paddingHorizontal: 12 }} label="저장" disabled={!valid || busy} onPress={() => save()} />
        </View>} />}
      <FlatList ref={scroll} data={d.blocks} keyExtractor={group => group[0].id}
        onScrollToIndexFailed={({ index, averageItemLength }) =>
          scroll.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })} onLayout={reveal} onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={16} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.pad, { gap: space.sm }, !!head && { paddingTop: 0 }]}
        ListHeaderComponent={live ? head : <>
          <Input label={past ? '운동 이름' : '루틴 이름'} value={d.name} change={name => edit({ ...own.shown().draft, name })}
            auto={!past && !d.name && !d.blocks.length} />
          {top}
        </>}
        ListFooterComponent={live ? d.blocks.length ? tools : undefined : manage && <View style={[styles.row, { gap: space.sm }]}>
          {manage.copy && <Button kind="secondary" label={edited ? '저장된 루틴 복제' : '루틴 복제'} disabled={busy} style={styles.fill} onPress={() => cancel(manage.copy)} />}
          <Button kind="danger" label={past ? '기록 삭제' : '루틴 삭제'} disabled={busy} style={styles.fill}
            onPress={() => ask({ title: manage.name + (past ? ' 기록을' : ' 루틴을') + ' 삭제할까요?',
              // It deletes the version it asked about. One that comes meanwhile stays.
              message: newer ? '저장된 내용이 삭제돼요. 수정을 시작한 뒤 바뀌어 지금 화면과 달라요.' : undefined, run: () => drop(manage.remove) })} />
        </View>}
        renderItem={({ item }) => <ExerciseCard group={item} source={live ? initial.source : null} meta={meta} max={view.max} program={program} guide={guide} layout={layout} warmups={warmups}
          rest={item.some(e => expanded.has(e.id)) ? d.rest?.from : undefined}
          activeExercise={live ? padExercise?.id : undefined} activeId={live ? followId : undefined} padExercise={pad && padExercise?.id}
          {...{ expanded, following, previous, memos, tips, writing, scale, pad, live, past, large, actions, activeRow }} />} />
      {!pad && !memoActive && <View key={scale} style={{ paddingHorizontal: CARD_INSET, paddingVertical: space.sm, backgroundColor: colors.surface,
        borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
        {!live ? tools : !d.blocks.length ? <Button label={addLabel} icon="plus" onPress={addExercise} /> :
          <View style={[styles.row, { gap: space.sm }]}>
            {undoReuse ? <UndoKey what="지난 기록 적용 취소" scale={scale} run={undo} />
              : bulk ? <UndoKey what="모두 완료 취소" scale={scale} run={undo} />
              : <UndoKey what="완료 취소" scale={scale} disabled={!d.undo} run={undo} />}
            <Pressable accessibilityRole="button"
              accessibilityLabel={spot ? [spot.index + 1 + '세트 완료하기', target, spot.exercise.name].filter(Boolean).join(', ') : '마치기'}
              onPress={e => {
                if (sameRecordPress(e.nativeEvent.timestamp || 0)) return;
                const { draft: d, warmups } = own.shown(), spot = current(d, warmups);
                if (spot) check(spot.set.id);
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

  return <PadContext.Provider value={controls}><ScreenKeyboardAvoid>
    <ExerciseOverlay ref={overlay} {...{ scale, focused, live }} apply={applyChoice} swap={freeSwap}>
      {live && <Live draft={d} program={program} focused={focused} padOpen={!!pad} compact={compact || (mode !== 'main' && mode !== 'finish')} change={change => {
        const { draft: d } = own.shown();
        if (d.rest) edit({ ...d, rest: change(d.rest) }, undefined, true);
      }}
        counts={counts} left={!!spot}
        finish={() => go('finish')} back={() => {
          if (pad || memoInput.current?.isFocused() || keyboard) hidePad();
          else if (mode !== 'main') go();
          else leave();
        }} />}
      {(failed || closed) && <Link danger text={(closed ? '불러오지' : '저장하지') + ' 못했어요 · 다시 시도'} run={() => { if (live) retry?.(); else save(); }} />}
      <View style={styles.fill}>
        <View style={styles.fill} pointerEvents={busy ? 'none' : 'auto'}>{panel()}</View>
        {/* Keep the default-change undo clear of the live action bar. */}
        {live && focused && inList && !typing && <ToastHost bottomOffset={BAR + 2 * space.sm} />}
      </View>
      {pad && !closed && <NumberPad field={pad.field} scale={scale} record={!!recording} ready={recording?.ready} next={advance} hide={hidePad} />}
    </ExerciseOverlay>
    {detail && detailId && <SetDetails result={detail.sets.find(s => s.id === detailId)!} group={groupOf(detail, detailId)!}
      canRate={live || past} close={() => showDetail(undefined)} save={(rpe, kind) => {
        const { draft: d, meta } = own.shown();
        edit(d, undefined, false, undefined, updateResult(meta, detailId, rpe, kind));
        showDetail(undefined);
      }} />}
    {live && <FinishSheet visible={mode === 'finish'} draft={d} {...{ counts, busy, stale, save, large, width, height, warmups, meta, confirmed }} extra={condition}
      confirm={rows => confirmBodyweight(ids => new Set([...ids, ...rows.flatMap(row => row.ids)]))}
      close={() => { if (!ending) go(); }} exited={() => { queueCorrection(jump.current); jump.current = null; }}
      jump={issue => { jump.current = issue; go(); }}
      discard={() => { if (!busy) { go(); ask({ title: '기록을 남기지 않고 운동을 끝낼까요?', label: '기록 없이 끝내기', run: () => cancel() }); } }} />}
    <ConfirmSheet visible={confirmAll} title={(spot?.exercise.name ?? '') + ' 남은 세트를 모두 완료할까요?'}
      message={confirmAll && spot ? bulkMessage(spot.exercise, warmups) : undefined}
      confirmLabel="모두 완료" confirmKind="primary" icon="check-circle" onConfirm={completeAll} onClose={() => askAll(false)} />
    <ConfirmSheet visible={!!remove} title={remove?.title ?? ''} message={remove?.message} confirmLabel={remove?.label} onConfirm={() => remove?.run()} onClose={() => ask(undefined)} />
  </ScreenKeyboardAvoid></PadContext.Provider>;
}

function bulkMessage(ex: Exercise, warmups: ReadonlySet<string>) {
  const count = ex.sets.filter(s => !s.done && !s.reps && !warmups.has(s.id)).length;
  return count ? '횟수가 비어 있는 ' + count + '세트도 완료로 표시해요.' : undefined;
}

type Notes = ReturnType<typeof parseAlternatives>;
type EditorActions = {
  details(id: string): void;
  skip(id: string, groupId: string): void;
  fill(id: string, groupId: string): void;
  draft(): Draft;
  back(): void;
  leave(): void;
  correct(issue: Issue): void;
  records(node: ViewInstance): void;
  tip(id: string): void;
  nextInput(): void;
  all(): void;
  toggle(id: string, header: ViewInstance | null): void;
  menu(picker: Picker, anchor: ViewInstance): void;
  /** False: it is done by now. */
  choose(id: string): boolean;
  pick(picker: Picker): void;
  /** `now`: as they are by then. */
  note(id: string, change: (now: Notes) => Partial<Notes>): void; reveal(): void; check(id: string): void; addSet(id: string): void;
  value(setId: string, change: SetEdit): void;
  reuse(setId: string, values: Values): void;
};
type RowProps = {
  live: boolean; past: boolean; large: boolean; layout: Grid;
  actions: RefObject<EditorActions>; activeRow: RefObject<ViewInstance | null>;
};

const ExerciseCard = memo(function ExerciseCard({ group, source, expanded, following, previous, memos, tips, writing, scale, pad, padExercise,
  activeExercise, activeId, meta, max, program, guide, warmups, rest, ...row }: RowProps & {
  /** The rest that is on, for a card that is open. */
  rest?: string;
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
    {group.map((ex, j) => <ExerciseRow key={ex.id} ex={ex} j={j} open={expanded.has(ex.id)} rest={rest}
      info={meta.find(e => e.id === ex.id)} guide={guide} maximum={max && relevantMax(ex.name, max)} program={program}
      sourceLabel={sourceSlot(source, ex.id)?.[0]} following={following.get(ex.id)} previous={previous}
      writing={writing} scale={scale} lastMemo={memos.get(clean(ex.name))?.[0]?.text} tip={tips.get(clean(ex.name))?.[0]?.text}
      pad={padExercise === ex.id ? pad : undefined} activeId={activeExercise === ex.id ? activeId : undefined} {...row} />)}
  </Card>;
});

const ExerciseRow = memo(function ExerciseRow({ ex, sourceLabel, j, open, activeId, following, previous, lastMemo, tip, writing,
  scale, pad, live, past, large, layout, actions, activeRow, info, guide, maximum, program, rest }:
  RowProps & { rest?: string; guide?: ReadonlyMap<string, string>; ex: Exercise; sourceLabel?: string; j: number; open: boolean; activeId?: string; following?: Following;
    lastMemo?: string; tip?: string; writing: Writing; scale: number; info?: ExerciseGroups; maximum?: number; program?: boolean;
    previous: ReturnType<typeof previousByExercise>; pad?: Target }) {
  const { colors } = useTheme();
  const anchor = useRef<ViewInstance>(null), menu = useRef<ViewInstance>(null);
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
    <View ref={anchor} collapsable={false} style={[styles.row, { gap: 0 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={ex.name + (open ? ' 접기' : ' 펼치기')}
        accessibilityState={{ expanded: open }} accessibilityValue={glance.length ? { text: glance.join(' · ') } : undefined} onPress={toggle}
        style={[styles.fill, styles.row, { minHeight: 52, paddingLeft: 4, paddingRight: open || !live ? 0 : 14, paddingVertical: 5, gap: 6 }]}>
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
      {(open || !live) && <Pressable ref={menu} collapsable={false} accessibilityRole="button" accessibilityLabel={ex.name + ' 메뉴'}
        style={styles.action} onPress={() => { if (menu.current) actions.current.menu(picker, menu.current); }}>
        <Icon name="more-vertical" size={20} color={colors.textMuted} />
      </Pressable>}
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
            skip={() => { if (!hidden) toggleGroup(); actions.current.skip(ex.id, group.id); }}
            fill={() => actions.current.fill(ex.id, group.id)} />}
          {!hidden && <SetRow s={s} k={k} name={ex.name} id={ex.id} result={info?.sets[k]} duration={!!timed(group)} planned={program && live}
            auto={s.done ? undefined : following?.get(s.id)} last={previousSet(last, k)} field={pad?.id === s.id ? pad.field : undefined}
            here={s.id === activeId} column={column} {...{ live, past, large, layout, scale, actions, activeRow }} />}
        </Fragment>;
      })}
      <CardFoot name={ex.name} scale={scale} recent={live ? previous.recent(ex.name) : undefined}
        reveal={node => actions.current.records(node)} add={() => actions.current.addSet(ex.id)} />
      {!live && !program && <Note name={ex.name} value={text} change={text => actions.current.note(ex.id, () => ({ text }))} focus={() => actions.current.reveal()} />}
      {!live && !past && <>
        <Pressable accessibilityRole="button" accessibilityLabel={ex.name + (tip ? ' 팁 수정' : ' 팁 추가')} onPress={() => actions.current.tip(ex.id)}
          style={[styles.line, { paddingHorizontal: 6 }]}>
          <Icon name="zap" size={15} color={colors.textMuted} />
          <Txt variant="small" tone="muted" numberOfLines={2} style={styles.fill}>{tip ? '팁: ' + tip : '팁 추가'}</Txt>
          <Icon name="edit-3" size={15} color={colors.textMuted} />
        </Pressable>
        <AlternativeChips name={ex.name} names={names} focus={() => actions.current.reveal()}
          change={change => actions.current.note(ex.id, now => ({ names: change(now.names) }))} />
      </>}
    </View>}
    {(live || (past && open)) && <MemoField key={'memo/' + ex.name} id={ex.id} name={ex.name} initial={ex.memo} writing={writing}
      scale={scale} folded={!open} started={live && done > 0} />}
  </View>;
});

/** What else an open exercise can do, side by side under its sets. */
function CardFoot({ name, scale, recent, reveal, add }: {
  name: string; scale: number; recent?: RecentSession[]; reveal: (node: ViewInstance) => void; add: () => void;
}) {
  const [show, expand] = useState(false);
  const history = useRef<ViewInstance>(null);
  return <>
    <View style={[styles.wrap, { marginTop: 4, marginBottom: 4 }]}>
      <Tile text="세트 추가" scale={scale} label={name + ' 세트 추가'} run={add} />
      {recent && <Tile text="최근 기록" scale={scale} label={name + ' 최근 기록 ' + (show ? '접기' : '펼치기')} selected={show}
        run={() => { Keyboard.dismiss(); expand(!show); }} />}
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
  const choose = () => !live || s.done || actions.current.choose(s.id);
  const unit = duration ? copy.seconds : copy.times;
  const last = planned ? s.last && [s.last.kg, s.last.reps] : recent;
  // Only a set that was, or last time was, done without weight says so. Otherwise the empty field asks for one.
  const noWeight = past || s.done || (last && !last[0]) ? copy.bodyOnly : '무게';
  // The fields already show these numbers.
  const repeated = last && last[0] === s.kg && last[1] === s.reps;
  const apply = last && !past && !s.done && !repeated ? {
    accessibilityRole: 'button' as const, accessibilityLabel: label + ' 지난번 ' + weight(last[0]) + ' × ' + (last[1] || '–') + unit + ' 적용',
    onPress: () => actions.current.reuse(s.id, { kg: last[0], reps: last[1] }),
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
      change={text => actions.current.value(s.id, { field: kind, value: text })} />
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
        onPress={() => actions.current.check(s.id)}>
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
  const [index, select, indexNow] = useNewest<number | undefined>(undefined);
  const [seconds, type, secondsNow] = useNewest(String(exercise.sets[0]?.seconds ?? 0));
  const all = index === undefined;
  return <Panel key={index ?? 'all'} title="휴식" close={close}>
    <Txt variant="bodyStrong">{all ? '전체 세트' : index + 1 + '세트'} (초)</Txt>
    <NumberInput label="휴식 시간(초)" id="" field="seconds" active={active} value={seconds} read={() => secondsNow.current} change={type} />
    <Button label={all ? '모두 적용' : '적용'} disabled={!seconds || (!past && !all && exercise.sets[index]?.done)}
      onPress={() => { if (secondsNow.current) apply(+secondsNow.current, exercise.sets[indexNow.current ?? -1]?.id); }} />
    {exercise.sets.length > 1 && <View>
      <Divider />
      {!all && <Row label="전체 세트" onPress={() => { hide(); select(undefined); }} />}
      {exercise.sets.map((s, i) => <Row key={s.id} label={i + 1 + '세트'} detail={duration(s.seconds)} detailBelow={large}
        radioChecked={index === i} onPress={() => { hide(); select(i); type(String(s.seconds)); }} />)}
    </View>}
  </Panel>;
}
