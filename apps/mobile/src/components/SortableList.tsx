import {
  createContext, memo, type ReactNode, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import { elevation, useTheme } from '@/theme';

import {
  applyEdgeInsets, clampDragOffset, classifyRelease, DEFAULT_ROW_HEIGHT, DRAG_BOUND_OVERSHOOT, DROP_SETTLE_MS, EDGE_START_SLOP, EDGE_ZONE, type EdgeInsets, edgeScrollStep, HOLD_DELAY_MS, HOLD_INPUT_GRACE_MS, isListBoundaryReached, isPressBlocked, leftHold, moveItem, nextScroll, type PressGuardState, releaseMotion, resolvePendingMove, settleDistance, slotFor, travelOf,
} from './sortableLogic';
import { holdReveal } from './useRevealInput';

/** A swipeable row handle that can be closed programmatically when another row opens or a drag begins. */
export interface CloseableSwipe {
  close: () => void;
}

let activeSwipe: CloseableSwipe | null = null;

/** Registers an open swipeable row and closes any previously open row so only one stays open at a time. */
export function registerOpenSwipe(target: CloseableSwipe): void {
  if (activeSwipe && activeSwipe !== target) {
    try {
      activeSwipe.close();
    } catch {
      // The previous row may already be unmounting.
    }
  }
  activeSwipe = target;
}

/** Clears the active swipe slot if `target` is still the registered row (call on close or unmount). */
export function unregisterOpenSwipe(target: CloseableSwipe): void {
  if (activeSwipe === target) activeSwipe = null;
}

/** Closes whichever swipeable row is currently open (e.g. when a drag or scroll starts). */
export function closeActiveSwipe(): void {
  const current = activeSwipe;
  activeSwipe = null;
  if (!current) return;
  try {
    current.close();
  } catch {
    // Row may already be unmounting.
  }
}

/** Closes any open swipeable row other than `except` (e.g. when tapping another row). */
export function closeOtherOpenSwipe(except?: CloseableSwipe): void {
  if (activeSwipe && activeSwipe !== except) closeActiveSwipe();
}

export interface SortScrollOptions {
  /** Extra insets (dp) subtracted from the viewport edges for auto-scroll (e.g. FAB clearance at the bottom). */
  edgeInsets?: EdgeInsets;
}

/**
 * The scroll view a sortable list lives in, so a held row can scroll it near the edges and lock it while dragging.
 * `setScrollEnabled` must reach the host ScrollView's `scrollEnabled` prop: on Android the ScrollView otherwise keeps
 * competing for the finger that is moving a row. Hosts get all of this from `useSortScroll`.
 */
export interface SortScroll {
  ref: RefObject<ScrollViewInstance | null>;
  /** Scroll offset and how far it can go (content height minus the visible height), kept by `useSortScroll`. */
  metrics: RefObject<{ y: number; max: number; content?: number; viewport?: number }>;
  /** True while a dragged row's rAF auto-scroll loop is actively driving `scrollTo`, so lagging native `onScroll` events do not clobber `metrics.current.y`. */
  autoScrolling?: RefObject<boolean>;
  setAutoScrolling?: (active: boolean) => void;
  edgeInsets?: EdgeInsets;
  setScrollEnabled?: (enabled: boolean) => void;
}

/**
 * A card around a sortable list (`SectionCard`) is raised over the cards beside it while one of its rows is lifted,
 * so a row dragged past its card's edge is drawn over the card above or below, not under it.
 */
export const SortLiftContext = createContext<((lifted: boolean) => void) | null>(null);

export const SortScrollContext = createContext<SortScroll | null>(null);

/** Grace window (ms) after auto-scroll stops so lagging in-flight native `onScroll` events do not overwrite `metrics.current.y`. */
const AUTO_SCROLL_SETTLE_MS = 80;
/** Minimum vertical scroll movement (dp) before an open swipeable row is dismissed automatically. */
const SWIPE_CLOSE_SCROLL_DP = 4;

/**
 * Everything a screen needs to host sortable lists in its ScrollView:
 * `<SortScrollContext.Provider value={context}><ScrollView ref={ref} scrollEnabled={scrollEnabled}
 * onScroll={onScroll} onScrollBeginDrag={onScrollBeginDrag} onLayout={onLayout} onContentSizeChange={onContentSizeChange} scrollEventThrottle={16} …>`.
 * The last two keep how far the list can scroll known before the owner has scrolled it at all, which a held row needs
 * to scroll it down from the top.
 */
export function useSortScroll(ref?: RefObject<ScrollViewInstance | null>, options?: SortScrollOptions) {
  const ownRef = useRef<ScrollViewInstance>(null);
  const scrollRef = ref ?? ownRef;
  const metrics = useRef({ y: 0, max: 0, content: 0, viewport: 0 });
  const autoScrolling = useRef(false);
  const autoScrollUntil = useRef(0);
  const swipeScrollOrigin = useRef<number | null>(null);
  const scrollLockCount = useRef(0);
  const [scrollEnabled, setScrollEnabledState] = useState(true);

  const setScrollEnabled = useCallback((enabled: boolean) => {
    if (!enabled) {
      scrollLockCount.current += 1;
      if (scrollLockCount.current === 1) { setScrollEnabledState(false); holdReveal(scrollRef, true); }
    } else {
      scrollLockCount.current = Math.max(0, scrollLockCount.current - 1);
      if (scrollLockCount.current === 0) { setScrollEnabledState(true); holdReveal(scrollRef, false); }
    }
  }, [scrollRef]);

  const setAutoScrolling = useCallback((active: boolean) => {
    autoScrolling.current = active;
    if (active) {
      autoScrollUntil.current = Date.now() + 120;
    } else {
      autoScrollUntil.current = Math.max(autoScrollUntil.current, Date.now() + AUTO_SCROLL_SETTLE_MS);
    }
  }, []);

  const edgeTop = options?.edgeInsets?.top ?? 0;
  const edgeBottom = options?.edgeInsets?.bottom ?? 0;
  const context = useMemo<SortScroll>(() => ({
    ref: scrollRef,
    metrics,
    autoScrolling,
    setAutoScrolling,
    edgeInsets: edgeTop || edgeBottom ? { top: edgeTop, bottom: edgeBottom } : undefined,
    setScrollEnabled,
  }), [scrollRef, setAutoScrolling, setScrollEnabled, edgeTop, edgeBottom]);

  const update = useCallback((next: Partial<{ y: number; content: number; viewport: number }>) => {
    const current = { ...metrics.current, ...next };
    const nextMax = Math.max(0, current.content - current.viewport);
    metrics.current = {
      ...current,
      y: Math.max(0, Math.min(current.y, nextMax)),
      max: nextMax,
    };
  }, []);

  const onScrollBeginDrag = useCallback(() => {
    swipeScrollOrigin.current = null;
    closeActiveSwipe();
  }, []);

  const onScroll = useCallback(({ nativeEvent: e }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next: Partial<{ y: number; content: number; viewport: number }> = {
      content: e.contentSize.height,
      viewport: e.layoutMeasurement.height,
    };
    if (!autoScrolling.current && Date.now() >= autoScrollUntil.current) {
      const nextY = e.contentOffset.y;
      if (activeSwipe) {
        if (swipeScrollOrigin.current === null) swipeScrollOrigin.current = metrics.current.y;
        if (Math.abs(nextY - swipeScrollOrigin.current) > SWIPE_CLOSE_SCROLL_DP) {
          swipeScrollOrigin.current = null;
          closeActiveSwipe();
        }
      } else {
        swipeScrollOrigin.current = null;
      }
      next.y = nextY;
    }
    update(next);
  }, [update]);

  const onLayout = useCallback((event: LayoutChangeEvent) => update({ viewport: event.nativeEvent.layout.height }), [update]);
  const onContentSizeChange = useCallback((_width: number, height: number) => update({ content: height }), [update]);
  const resetScroll = useCallback((y = 0) => {
    autoScrolling.current = false;
    autoScrollUntil.current = 0;
    swipeScrollOrigin.current = null;
    const clamped = Math.max(0, y);
    update({ y: clamped });
    scrollRef.current?.scrollTo({ y: clamped, animated: false });
  }, [scrollRef, update]);

  return { ref: scrollRef, metrics, context, scrollEnabled, onScroll, onScrollBeginDrag, onLayout, onContentSizeChange, resetScroll };
}

/** What a row's content (TaskRow) can ask of the sortable list around it. */
export interface SortableRowState {
  /** A row of this list is being held or dragged: horizontal swipes should stay off. */
  subscribe: (listener: () => void) => () => void;
  isDragging: () => boolean;
  /** True while a row is held and for a moment after release, so that release never counts as a tap. */
  pressBlocked: () => boolean;
}

export const SortableRowContext = createContext<SortableRowState | null>(null);

/** The immediate-drag gesture of the row around a `SortableHandle`. */
const SortableHandleContext = createContext<ReturnType<typeof Gesture.Pan> | null>(null);

/**
 * Smoke-test builds (EXPO_PUBLIC_SELF_CHECK=1) set `log` to trace each row gesture's state changes to logcat
 * (features/selfCheck/DragCheck); it stays null in the app.
 */
export const sortableTrace: { log: ((line: string) => void) | null } = { log: null };

/**
 * A grip (≡) inside a sortable row: moving a finger on it picks the row up at once, without the long press. Outside a
 * sortable list (or while the list is off) it only draws its child.
 */
export function SortableHandle({ children }: { children: ReactNode }) {
  const gesture = useContext(SortableHandleContext);
  if (!gesture) return <>{children}</>;
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false}>{children}</View>
    </GestureDetector>
  );
}

const SortableHoldContext = createContext<(blocked: boolean) => void>(() => {});

/**
 * For a control with a long press of its own inside a row: `true` on press-in, `false` on press-out. A finger resting on
 * it then never picks the row up; the rest of the row still does.
 */
export const useHoldBlock = () => useContext(SortableHoldContext);

const noSubscribe = () => () => {};
const notDragging = () => false;

/** Whether the list around this row is mid-drag, and its tap guard. Outside a sortable list: never dragging, never blocked. */
export function useSortableRow(): { dragging: boolean; pressBlocked: () => boolean } {
  const state = useContext(SortableRowContext);
  const dragging = useSyncExternalStore(state?.subscribe ?? noSubscribe, state?.isDragging ?? notDragging, state?.isDragging ?? notDragging);
  const pressBlocked = state?.pressBlocked ?? notDragging;
  return useMemo(() => ({ dragging, pressBlocked }), [dragging, pressBlocked]);
}

interface Drag {
  /** Index being dragged, or -1 when idle. */
  active: SharedValue<number>;
  /** Slot the dragged row would land in if released now. */
  target: SharedValue<number>;
  offset: SharedValue<number>;
  /** Only the lifted row's height is needed by sibling animations. Publish it once per lift. */
  liftedHeight: SharedValue<number>;
  /** On JS, slot calculation still needs every measured height, including expanded subtasks. */
  sizesRef: RefObject<number[]>;
}

interface Guard {
  state: PressGuardState;
  begin: (index: number) => void;
  end: () => void;
}

const RESTING_ROW_STYLE = {
  backgroundColor: 'transparent',
  borderRadius: 0,
  borderWidth: 0,
  borderColor: 'transparent',
  shadowOpacity: 0,
  elevation: 0,
} as const;

const SortableRow = memo(function SortableRow({ itemKey, index, count, drag, guard, enabled, draggable, minSlot, isSettlingDrop, onCancelDrop, onScheduleDrop, onMeasure, canHold, onHoldIndex, detail, children }: {
  itemKey: string; index: number; count: number; drag: Drag; guard: Guard; enabled: boolean;
  /** False for non-draggable rows such as section headers; they still measure and shift during drags. */
  draggable: boolean;
  /** Lowest slot index a lifted row may settle in (`1` when index 0 is a non-draggable leading header). */
  minSlot: number;
  /** True while a prior drop is still sliding/committing so a rapid drag cannot discard it. */
  isSettlingDrop: () => boolean;
  /** Moves with the row but sits outside its long-press detector (a task's inline subtasks). */
  detail?: ReactNode;
  onCancelDrop: () => void;
  onScheduleDrop: (from: number, to: number) => void;
  onMeasure: (key: string, index: number, height: number) => void;
  /** Whether a long press released without moving triggers `onHoldIndex` (e.g. entering multi-select). */
  canHold: boolean;
  onHoldIndex?: (index: number) => void;
  children: ReactNode;
}) {
  const { colors, isDark } = useTheme();
  const { active, target, offset, liftedHeight, sizesRef } = drag;
  const scroll = useContext(SortScrollContext);
  const liftCard = useContext(SortLiftContext);
  const edgeRaf = useRef<number | null>(null);
  const dragSessionRef = useRef(0);
  const lastFrameTime = useRef(0);
  const didAutoScroll = useRef(false);
  const cardLifted = useRef(false);
  const pointer = useRef({ held: false, y: 0, startX: 0, startY: 0, translation: 0, startScroll: 0, maxTravel: 0 });
  const scrollLocked = useRef(false);
  /** Which of the row's two pick-up gestures holds it now. */
  const owner = useRef<'hold' | 'handle' | null>(null);
  /**
   * Whether this row is lifted, on the JS thread. The `active` shared value cannot answer that here: on a device a value
   * set from JS reaches the UI thread later and `get()` reads it back from there, so right after the pick-up it still
   * said -1 and the edge auto-scroll never started (emulator check, cases f and g).
   */
  const isLifted = useRef(false);
  /** The slot the lifted row would land in, on the JS thread for the same reason (`target` mirrors it for the UI). */
  const slotRef = useRef(index);
  /** The latest hold callback, read at release (the gestures are built once, see below). */
  const holdRef = useRef<(() => void) | undefined>(canHold && onHoldIndex ? () => onHoldIndex(index) : undefined);
  useEffect(() => {
    holdRef.current = canHold && onHoldIndex ? () => onHoldIndex(index) : undefined;
  });
  const trace = sortableTrace.log;
  /** The pending pick-up of a hold, and where its finger went down (window coordinates). */
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const downAt = useRef({ x: 0, y: 0 });
  const holdBlocked = useRef(false);
  const blockHold = useCallback((blocked: boolean) => { holdBlocked.current = blocked; }, []);
  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);

  const setCardLifted = useCallback((lifted: boolean) => {
    if (cardLifted.current === lifted) return;
    cardLifted.current = lifted;
    liftCard?.(lifted);
  }, [liftCard]);

  const stopEdgeScroll = useCallback(() => {
    dragSessionRef.current += 1;
    pointer.current.held = false;
    if (edgeRaf.current !== null) {
      cancelAnimationFrame(edgeRaf.current);
      edgeRaf.current = null;
    }
    lastFrameTime.current = 0;
    if (didAutoScroll.current) {
      didAutoScroll.current = false;
      scroll?.setAutoScrolling?.(false);
    }
    setCardLifted(false);
  }, [scroll, setCardLifted]);

  const lockScroll = useCallback(() => {
    if (scrollLocked.current) return;
    scrollLocked.current = true;
    scroll?.setScrollEnabled?.(false);
  }, [scroll]);

  const unlockScroll = useCallback(() => {
    if (!scrollLocked.current) return;
    scrollLocked.current = false;
    scroll?.setScrollEnabled?.(true);
  }, [scroll]);

  // A row that goes away mid-gesture (the list switched to selection, the task was deleted) must not leave the
  // screen unable to scroll or the list believing a row is still held.
  useEffect(() => () => {
    clearHold();
    stopEdgeScroll();
    unlockScroll();
    if (guard.state.activeIndex === index) guard.end();
  }, [guard, index, stopEdgeScroll, unlockScroll, clearHold]);

  const moveRow = (rawDistance: number, releasing = false) => {
    const distance = clampDragOffset(sizesRef.current, index, count, rawDistance, DRAG_BOUND_OVERSHOOT, minSlot);
    if (!releasing) offset.set(distance);
    const slot = slotFor(sizesRef.current, index, count, distance, minSlot);
    trace?.(`${releasing ? 'release' : 'hold update'} row=${index} distance=${Math.round(distance)} slot=${slot} sizes=${sizesRef.current.map(Math.round).join('/')}`);
    if (slot !== slotRef.current) {
      slotRef.current = slot;
      if (!releasing) haptic.tap();
      target.set(slot);
    }
    return slot;
  };

  const resetRow = (duration: number) => {
    isLifted.current = false;
    offset.set(withTiming(0, { duration }));
    active.set(-1);
    target.set(-1);
  };

  const canDrag = enabled && draggable && count > minSlot + 1;
  const canHoldOnly = enabled && draggable && !canDrag && canHold && !!onHoldIndex;

  // Gesture builder methods register these handlers. Their refs are read only during touch events.
  // `runOnJS(true)`: every callback runs on the JS thread, so it may touch React state and refs directly.
  // Two ways to pick a row up, with the same handlers: a long press anywhere on the row (a hold released in place is
  // `onHold`), and an immediate drag from its `SortableHandle` (a release in place does nothing).
  /* eslint-disable react-hooks/refs */
  const buildPan = (viaHandle: boolean) => {
    const kind = viaHandle ? 'handle' : 'hold';
    // Only the gesture that picked the row up may move or release it (the other one is cancelled when it starts).
    const mine = () => owner.current === kind;
    const base = Gesture.Pan().enabled(viaHandle ? canDrag : canDrag || canHoldOnly);
    // The handle picks up at once on a small vertical move. The hold is activated by hand (`manualActivation`) after
    // HOLD_DELAY_MS unless the finger left HOLD_TOLERANCE first: Pan's own `activateAfterLongPress` gives up at the 8 dp
    // touch slop, which a real fingertip (and Android 17's touch resampling, in the emulator check) can exceed while
    // holding still. A faster or longer move before that fails the hold, so the ScrollView scrolls or the row swipes.
    const started = viaHandle
      ? base.activeOffsetY([-4, 4]).failOffsetX([-16, 16])
      : base.manualActivation(true)
        .onTouchesDown((event, manager) => {
          const touch = event.allTouches[0];
          clearHold();
          if (!touch || event.numberOfTouches > 1 || (guard.state.activeIndex !== -1 && guard.state.activeIndex !== index)) {
            if (event.numberOfTouches > 1 || guard.state.activeIndex !== -1) manager.fail();
            return;
          }
          downAt.current = { x: touch.absoluteX, y: touch.absoluteY };
          const due = performance.now() + HOLD_DELAY_MS;
          const activate = () => {
            holdTimer.current = null;
            if (holdBlocked.current) return;
            trace?.(`${kind} activate row=${index} t=${Date.now()}`);
            manager.activate();
          };
          holdTimer.current = setTimeout(() => {
            // Only a late timer can outrun an already queued finger-up during a JS stall.
            if (performance.now() - due >= HOLD_INPUT_GRACE_MS) holdTimer.current = setTimeout(activate, HOLD_INPUT_GRACE_MS);
            else activate();
          }, HOLD_DELAY_MS);
        })
        .onTouchesMove((event, manager) => {
          const touch = event.allTouches[0];
          if (touch) trace?.(`${kind} move row=${index} x=${Math.round(touch.absoluteX)} y=${Math.round(touch.absoluteY)} t=${Date.now()}`);
          if (!holdTimer.current || !touch) return;
          if (event.numberOfTouches > 1 || leftHold(touch.absoluteX - downAt.current.x, touch.absoluteY - downAt.current.y)) {
            clearHold();
            trace?.(`${kind} left-hold row=${index} t=${Date.now()}`);
            manager.fail();
          }
        })
        .onTouchesUp(clearHold)
        .onTouchesCancelled(clearHold);
    const traced = trace
      ? started.onBegin((event) => trace(`${kind} begin row=${index} y=${Math.round(event.absoluteY)} t=${Date.now()}`))
      : started;
    return traced
      .runOnJS(true)
      .onStart((event) => {
        clearHold();
        // Reject if another row is already being dragged, a drop is still settling, or the other gesture owns this row.
        if (isSettlingDrop() || (guard.state.activeIndex !== -1 && guard.state.activeIndex !== index) || (owner.current !== null && owner.current !== kind)) {
          return;
        }
        trace?.(`${kind} start row=${index} t=${Date.now()}`);
        closeActiveSwipe();
        if (!canDrag) {
          // Single-item list: run the hold action (e.g. enter multi-select) without lifting/dragging uselessly.
          owner.current = kind;
          guard.begin(index);
          haptic.medium();
          holdRef.current?.();
          return;
        }
        owner.current = kind;
        haptic.medium();
        guard.begin(index);
        lockScroll();
        offset.set(0);
        target.set(index);
        slotRef.current = index;
        liftedHeight.set(sizesRef.current[index] ?? DEFAULT_ROW_HEIGHT);
        active.set(index);
        stopEdgeScroll();
        const session = ++dragSessionRef.current;
        isLifted.current = true;
        pointer.current = {
          held: true,
          y: event.absoluteY,
          startX: event.absoluteX,
          startY: event.absoluteY,
          translation: 0,
          startScroll: scroll?.metrics.current.y ?? 0,
          maxTravel: 0,
        };
        setCardLifted(true);
        trace?.(`lift card=${liftCard ? 'yes' : 'no'}`);
        // Edge auto-scroll: the list's visible frame, in window coordinates, which are the finger's too (the emulator
        // check measured them equal). Not measured through the row: inside a scrolled list Android reports the row's
        // window position without the scroll, which put the frame a whole scroll away (the list ran the wrong way).
        const scrollView = scroll?.ref.current;
        if (!scrollView) return;
        scrollView.measureInWindow((_x, top, _width, height) => {
          const frame = { top, bottom: top + height };
          trace?.(`edge frame top=${Math.round(frame.top)} bottom=${Math.round(frame.bottom)} finger=${Math.round(pointer.current.y)} scrollY=${Math.round(scroll.metrics.current.y)} max=${Math.round(scroll.metrics.current.max)}`);
          if (dragSessionRef.current !== session || !pointer.current.held || !isLifted.current || height <= 0) return;
          if (edgeRaf.current !== null) {
            cancelAnimationFrame(edgeRaf.current);
            edgeRaf.current = null;
          }
          const effective = applyEdgeInsets(frame.top, frame.bottom, scroll.edgeInsets);
          const boundaryMargin = Math.min(EDGE_ZONE, Math.max(0, (effective.bottom - effective.top) * 0.25));
          lastFrameTime.current = 0;

          const clearAutoScrolling = () => {
            if (!didAutoScroll.current) return;
            didAutoScroll.current = false;
            scroll.setAutoScrolling?.(false);
          };

          const tick = (now: number) => {
            if (dragSessionRef.current !== session || !pointer.current.held || !isLifted.current) {
              edgeRaf.current = null;
              clearAutoScrolling();
              return;
            }
            const dt = lastFrameTime.current > 0 ? Math.min(48, Math.max(0, now - lastFrameTime.current)) : 16.67;
            lastFrameTime.current = now;
            const scale = dt / 16.67;

            const { y, translation, startScroll, maxTravel } = pointer.current;
            // Handle drags auto-scroll immediately; hold drags wait for a slight nudge so picking up a row in a zone doesn't run away.
            if (!viaHandle && maxTravel < EDGE_START_SLOP && Math.abs(translation) < EDGE_START_SLOP) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            const metrics = scroll.metrics.current;
            const step = edgeScrollStep(y, effective.top, effective.bottom);
            if (!step) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            const sizes = sizesRef.current;
            const rawDistance = translation + (metrics.y - startScroll);
            const firstSettle = settleDistance(sizes, index, minSlot);
            const lastSettle = settleDistance(sizes, index, count - 1);
            const boundarySlotY = pointer.current.startY + (step < 0 ? firstSettle : lastSettle) - (metrics.y - startScroll);
            if (isListBoundaryReached({
              step,
              slot: slotRef.current,
              count,
              rawDistance,
              minOffset: firstSettle - DRAG_BOUND_OVERSHOOT,
              maxOffset: lastSettle + DRAG_BOUND_OVERSHOOT,
              boundarySlotY,
              top: effective.top,
              bottom: effective.bottom,
              margin: boundaryMargin,
              minSlot,
            })) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            const next = nextScroll(metrics.y, step * scale, metrics.max);
            if (next === metrics.y) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            if (!didAutoScroll.current) {
              didAutoScroll.current = true;
              scroll.setAutoScrolling?.(true);
            }
            metrics.y = next;
            // Programmatic scrolling works while `scrollEnabled` is false; only the finger is ignored.
            scrollView.scrollTo({ y: next, animated: false });
            const nextRawDistance = translation + (next - startScroll);
            pointer.current.maxTravel = Math.max(pointer.current.maxTravel, Math.abs(nextRawDistance));
            // The row stays under the finger while the list moves under it.
            moveRow(nextRawDistance);
            edgeRaf.current = requestAnimationFrame(tick);
          };

          edgeRaf.current = requestAnimationFrame(tick);
        });
      })
      .onUpdate((event) => {
        if (!mine() || !isLifted.current) return;
        pointer.current.y = event.absoluteY;
        // Measured from where the finger was at pick-up, not from Pan's own translation: on Android that restarts at the
        // first move after a long-press activation, which left the row trailing the finger.
        const translationX = event.absoluteX - pointer.current.startX;
        const translation = event.absoluteY - pointer.current.startY;
        pointer.current.translation = translation;
        pointer.current.maxTravel = Math.max(pointer.current.maxTravel, travelOf(translationX, translation));
        moveRow(translation + (scroll ? scroll.metrics.current.y - pointer.current.startScroll : 0));
      })
      .onEnd((event, success) => {
        trace?.(`${kind} end row=${index} success=${success} mine=${mine()} y=${Math.round(event.absoluteY)} dy=${Math.round(event.translationY)} t=${Date.now()}`);
        if (!mine()) return;
        stopEdgeScroll();
        unlockScroll();
        if (!isLifted.current) {
          guard.end();
          return;
        }
        onCancelDrop();
        const release = releaseMotion(pointer.current, event, scroll?.metrics.current.y ?? 0);
        const outcome = classifyRelease({
          success,
          ...release,
          canHold: !viaHandle && !!holdRef.current,
        });
        guard.end();
        if (outcome === 'hold') {
          resetRow(120);
          haptic.tap();
          holdRef.current?.();
          return;
        }
        if (outcome === 'cancel') {
          resetRow(140);
          return;
        }
        isLifted.current = false;
        const slot = moveRow(release.translationY, true);
        offset.set(withTiming(settleDistance(sizesRef.current, index, slot), { duration: 140 }));
        // Commit after the row has slid into its slot, so the list re-renders in place.
        onScheduleDrop(index, slot);
      })
      .onFinalize((_event, success) => {
        if (!viaHandle) clearHold();
        trace?.(`${kind} finalize row=${index} success=${success} mine=${mine()} t=${Date.now()}`);
        if (!mine()) return;
        owner.current = null;
        // Always runs last for the gesture that held the row (ended or cancelled): nothing may stay locked.
        stopEdgeScroll();
        unlockScroll();
        if (guard.state.activeIndex === index) guard.end();
        if (!success && isLifted.current) {
          onCancelDrop();
          resetRow(140);
        }
      });
  };
  // Built once per row position, not on every render: the screen re-renders while a row is held (the scroll lock is
  // React state), and a gesture rebuilt then would push a fresh config to the native handler in the middle of the touch.
  /* eslint-disable react-hooks/exhaustive-deps */
  const pan = useMemo(() => buildPan(false), [canDrag, canHoldOnly, index, count, minSlot, trace]);
  const handlePan = useMemo(() => buildPan(true), [canDrag, index, count, minSlot, trace]);
  /* eslint-enable react-hooks/exhaustive-deps, react-hooks/refs */

  const style = useAnimatedStyle(() => {
    const dragging = active.value;
    if (dragging === index) {
      return { transform: [{ translateY: offset.value }, { scale: withSpring(1.02) }], zIndex: 10, opacity: 0.97 };
    }
    let shift = 0;
    if (dragging !== -1) {
      const size = liftedHeight.value;
      if (dragging < index && index <= target.value) shift = -size;
      else if (target.value <= index && index < dragging) shift = size;
    }
    return {
      transform: [{ translateY: dragging === -1 ? 0 : withTiming(shift, { duration: 160 }) }, { scale: 1 }],
      zIndex: 0, opacity: 1,
    };
  });

  const raised = isDark
    ? {
      backgroundColor: colors.surfaceElevated,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      ...elevation(colors, 2),
    }
    : {
      backgroundColor: colors.surface,
      borderRadius: 12,
      borderWidth: 0,
      borderColor: 'transparent',
      ...elevation(colors, 2),
    };
  const lifted = useAnimatedStyle(() => (active.value === index ? raised : RESTING_ROW_STYLE));

  const measure = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (height > 0) onMeasure(itemKey, index, height);
  };

  return (
    <Animated.View onLayout={measure} style={[style, lifted]}>
      {draggable ? (
        <SortableHandleContext.Provider value={handlePan}>
          <GestureDetector gesture={pan}>
            <View collapsable={false}>
              <SortableHoldContext.Provider value={blockHold}>{children}</SortableHoldContext.Provider>
            </View>
          </GestureDetector>
        </SortableHandleContext.Provider>
      ) : (
        <View collapsable={false}>{children}</View>
      )}
      {detail}
    </Animated.View>
  );
});

/**
 * A vertical list whose rows can be picked up with a long press and dropped in a new order. A long press released
 * in place calls `onHold` instead (the task lists enter multi-select with it). Rows read the tap guard and the
 * drag state through `useSortableRow`.
 */
export function SortableList<T>({ items, keyOf, renderItem, renderDetail, onReorder, onHold, canHoldItem, canDragItem, enabled = true }: {
  items: T[];
  keyOf: (item: T) => string;
  /** The part of the row a long press picks up. */
  renderItem: (item: T, index: number) => ReactNode;
  /**
   * Drawn under the row and dragged with it, but a long press on it does not pick the row up (inline subtasks: their
   * own long press opens their menu, never the parent's hold).
   */
  renderDetail?: (item: T, index: number) => ReactNode;
  onReorder: (items: T[], moved: T) => void;
  /** Long press and release in place; long press and move still drags. */
  onHold?: (item: T) => void;
  /** Optional filter deciding which items respond to `onHold`; other items still drag to reorder. */
  canHoldItem?: (item: T) => boolean;
  /**
   * Optional filter deciding which items can be picked up and dragged (defaults to all items). Non-draggable rows
   * (such as section headers) do not intercept touch gestures, still animate out of the way during drags, and when
   * index 0 is non-draggable, dragged items cannot land above index 0 (`minSlot = 1`).
   */
  canDragItem?: (item: T) => boolean;
  enabled?: boolean;
}) {
  const active = useSharedValue(-1);
  const target = useSharedValue(-1);
  const offset = useSharedValue(0);
  const liftedHeight = useSharedValue(DEFAULT_ROW_HEIGHT);
  const sizesRef = useRef<number[]>([]);
  const heightByKeyRef = useRef<Map<string, number>>(new Map());
  const drag = useMemo<Drag>(() => ({ active, target, offset, liftedHeight, sizesRef }), [active, target, offset, liftedHeight]);
  const keys = items.map(keyOf);
  const order = keys.join('|');
  const minSlot = canDragItem && items.length > 0 && !canDragItem(items[0]) ? 1 : 0;
  const dropTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDrop = useRef<{ fromKey: string; toKey: string } | null>(null);
  const dropCommitted = useRef(false);
  const latest = useRef({ items, keys, onReorder, onHold, minSlot });

  // The tap guard and drag flag live outside React state, so holding a row re-renders only the rows that listen.
  const [{ guard, rowState }] = useState(() => {
    const listeners = new Set<() => void>();
    const state: PressGuardState = { activeIndex: -1, endedAt: 0 };
    const notify = () => listeners.forEach((listener) => listener());
    const guard: Guard = {
      state,
      begin: (index) => {
        state.activeIndex = index;
        notify();
      },
      end: () => {
        if (state.activeIndex === -1 && state.endedAt > 0) return;
        state.activeIndex = -1;
        state.endedAt = Date.now();
        notify();
      },
    };
    const rowState: SortableRowState = {
      subscribe: (listener) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      isDragging: () => state.activeIndex !== -1,
      pressBlocked: () => isPressBlocked(state, Date.now()),
    };
    return { guard, rowState };
  });

  useLayoutEffect(() => {
    latest.current = { items, keys, onReorder, onHold, minSlot };
  });

  const handleHoldIndex = useCallback((index: number) => {
    const item = latest.current.items[index];
    if (item !== undefined) latest.current.onHold?.(item);
  }, []);

  const clearTimers = useCallback(() => {
    if (dropTimer.current) {
      clearTimeout(dropTimer.current);
      dropTimer.current = null;
    }
    if (fallbackResetTimer.current) {
      clearTimeout(fallbackResetTimer.current);
      fallbackResetTimer.current = null;
    }
  }, []);

  const resetTransforms = useCallback(() => {
    dropCommitted.current = false;
    active.set(-1);
    target.set(-1);
    offset.set(0);
  }, [active, offset, target]);

  const commitPendingDrop = useCallback(() => {
    const pending = pendingDrop.current;
    if (!pending) return false;
    pendingDrop.current = null;
    if (dropTimer.current) {
      clearTimeout(dropTimer.current);
      dropTimer.current = null;
    }
    const { items: currentItems, keys: currentKeys, onReorder: reorder, minSlot: currentMinSlot } = latest.current;
    const resolved = resolvePendingMove(currentKeys, pending.fromKey, pending.toKey);
    if (!resolved || resolved.from < currentMinSlot || resolved.to < currentMinSlot) {
      resetTransforms();
      return false;
    }
    const next = moveItem(currentItems, resolved.from, resolved.to);
    if (next === currentItems) {
      resetTransforms();
      return false;
    }
    dropCommitted.current = true;
    // Commit reorder before clearing transforms; useLayoutEffect([order]) clears them right as the new order paints.
    reorder(next.slice(), currentItems[resolved.from]);
    // Safety net if the caller rejects or no-ops the reorder so `order` never changes.
    if (fallbackResetTimer.current) clearTimeout(fallbackResetTimer.current);
    fallbackResetTimer.current = setTimeout(() => {
      fallbackResetTimer.current = null;
      resetTransforms();
    }, 120);
    return true;
  }, [resetTransforms]);

  const isSettlingDrop = useCallback(() => pendingDrop.current !== null || dropCommitted.current, []);

  // Never discard a valid pending or already-committed drop; only clear idle/stale fallback timers.
  const cancelDrop = useCallback(() => {
    if (pendingDrop.current) {
      commitPendingDrop();
      return;
    }
    if (dropCommitted.current) return;
    clearTimers();
  }, [clearTimers, commitPendingDrop]);

  useEffect(() => () => {
    if (pendingDrop.current) commitPendingDrop();
    clearTimers();
  }, [clearTimers, commitPendingDrop]);

  const syncSizes = useCallback((currentKeys: readonly string[]) => {
    const map = heightByKeyRef.current;
    const nextSizes = currentKeys.map((k) => map.get(k) ?? DEFAULT_ROW_HEIGHT);
    sizesRef.current = nextSizes;
    if (map.size > currentKeys.length + 16) {
      const keep = new Set(currentKeys);
      map.forEach((_value, key) => {
        if (!keep.has(key)) map.delete(key);
      });
    }
  }, []);

  useLayoutEffect(() => {
    syncSizes(latest.current.keys);
    if (pendingDrop.current) {
      commitPendingDrop();
      return;
    }
    clearTimers();
    // Rows now sit in their new slots; clear the transforms in the same commit frame to avoid a 1-frame snap-back flash.
    resetTransforms();
  }, [order, clearTimers, commitPendingDrop, resetTransforms, syncSizes]);

  const measureRow = useCallback((key: string, index: number, height: number) => {
    if (height <= 0) return;
    const prev = heightByKeyRef.current.get(key);
    if (prev === height && sizesRef.current[index] === height) return;
    heightByKeyRef.current.set(key, height);
    sizesRef.current[index] = height;
    if (guard.state.activeIndex === index) liftedHeight.set(height);
  }, [guard, liftedHeight]);

  const scheduleDrop = useCallback((from: number, to: number) => {
    clearTimers();
    const { keys: currentKeys, minSlot: currentMinSlot } = latest.current;
    if (from === to || from < currentMinSlot || to < currentMinSlot || from >= currentKeys.length || to >= currentKeys.length) {
      pendingDrop.current = null;
      fallbackResetTimer.current = setTimeout(() => {
        fallbackResetTimer.current = null;
        resetTransforms();
      }, DROP_SETTLE_MS);
      return;
    }
    pendingDrop.current = { fromKey: currentKeys[from], toKey: currentKeys[to] };
    dropTimer.current = setTimeout(() => {
      dropTimer.current = null;
      commitPendingDrop();
    }, DROP_SETTLE_MS);
  }, [clearTimers, commitPendingDrop, resetTransforms]);

  return (
    <SortableRowContext.Provider value={rowState}>
      <View>
        {items.map((item, index) => {
          const itemKey = keys[index];
          const itemDraggable = !canDragItem || canDragItem(item);
          const itemCanHold = itemDraggable && !!onHold && (!canHoldItem || canHoldItem(item));
          return (
            <SortableRow
              key={itemKey} itemKey={itemKey} index={index} count={items.length} drag={drag} guard={guard} enabled={enabled}
              draggable={itemDraggable} minSlot={minSlot}
              isSettlingDrop={isSettlingDrop} onCancelDrop={cancelDrop} onScheduleDrop={scheduleDrop} onMeasure={measureRow}
              canHold={itemCanHold} onHoldIndex={itemCanHold ? handleHoldIndex : undefined}
              detail={renderDetail?.(item, index)}>
              {renderItem(item, index)}
            </SortableRow>
          );
        })}
      </View>
    </SortableRowContext.Provider>
  );
}
