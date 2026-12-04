import {
  createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, StyleSheet, View, type ViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import { elevation, useTheme } from '@/theme';

import {
  classifyRelease, edgeScrollStep, HOLD_DELAY_MS, HOLD_SLOP, isPressBlocked, leftHold, moveItem, nextScroll, type PressGuardState, settleDistance, slotFor, travelOf,
} from './sortableLogic';

/**
 * The scroll view a sortable list lives in, so a held row can scroll it near the edges and lock it while dragging.
 * `setScrollEnabled` must reach the host ScrollView's `scrollEnabled` prop: on Android the ScrollView otherwise keeps
 * competing for the finger that is moving a row. Hosts get all of this from `useSortScroll`.
 */
export interface SortScroll {
  ref: RefObject<ScrollViewInstance | null>;
  /** Scroll offset and how far it can go (content height minus the visible height), kept by `useSortScroll`. */
  metrics: RefObject<{ y: number; max: number; content?: number; viewport?: number }>;
  setScrollEnabled?: (enabled: boolean) => void;
}

/**
 * A card around a sortable list (`SectionCard`) is raised over the cards beside it while one of its rows is lifted,
 * so a row dragged past its card's edge is drawn over the card above or below, not under it.
 */
export const SortLiftContext = createContext<((lifted: boolean) => void) | null>(null);

export const SortScrollContext = createContext<SortScroll | null>(null);

/**
 * Everything a screen needs to host sortable lists in its ScrollView:
 * `<SortScrollContext.Provider value={context}><ScrollView ref={ref} scrollEnabled={scrollEnabled}
 * onScroll={onScroll} onLayout={onLayout} onContentSizeChange={onContentSizeChange} scrollEventThrottle={16} …>`.
 * The last two keep how far the list can scroll known before the owner has scrolled it at all, which a held row needs
 * to scroll it down from the top.
 */
export function useSortScroll(ref?: RefObject<ScrollViewInstance | null>) {
  const ownRef = useRef<ScrollViewInstance>(null);
  const scrollRef = ref ?? ownRef;
  const metrics = useRef({ y: 0, max: 0, content: 0, viewport: 0 });
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const context = useMemo<SortScroll>(() => ({ ref: scrollRef, metrics, setScrollEnabled }), [scrollRef]);
  const update = useCallback((next: Partial<{ y: number; content: number; viewport: number }>) => {
    const current = { ...metrics.current, ...next };
    metrics.current = { ...current, max: Math.max(0, current.content - current.viewport) };
  }, []);
  const onScroll = useCallback(({ nativeEvent: e }: NativeSyntheticEvent<NativeScrollEvent>) => {
    update({ y: e.contentOffset.y, content: e.contentSize.height, viewport: e.layoutMeasurement.height });
  }, [update]);
  const onLayout = useCallback((event: LayoutChangeEvent) => update({ viewport: event.nativeEvent.layout.height }), [update]);
  const onContentSizeChange = useCallback((_width: number, height: number) => update({ content: height }), [update]);
  return { ref: scrollRef, metrics, context, scrollEnabled, onScroll, onLayout, onContentSizeChange };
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

const noSubscribe = () => () => {};
const notDragging = () => false;

/** Whether the list around this row is mid-drag, and its tap guard. Outside a sortable list: never dragging, never blocked. */
export function useSortableRow(): { dragging: boolean; pressBlocked: () => boolean } {
  const state = useContext(SortableRowContext);
  const dragging = useSyncExternalStore(state?.subscribe ?? noSubscribe, state?.isDragging ?? notDragging, state?.isDragging ?? notDragging);
  return { dragging, pressBlocked: state?.pressBlocked ?? notDragging };
}

interface Drag {
  /** Index being dragged, or -1 when idle. */
  active: SharedValue<number>;
  /** Slot the dragged row would land in if released now. */
  target: SharedValue<number>;
  offset: SharedValue<number>;
  heights: SharedValue<number[]>;
  /**
   * The same row heights, kept on the JS thread and always complete. On a device a shared value written from JS reaches
   * the UI thread later, so rows that measure in the same frame and each copy `heights.get()` lose each other's entries
   * (the web has no second thread, so it never showed); every row writes here and the whole array is sent on.
   */
  sizesRef: RefObject<number[]>;
}

interface Guard {
  state: PressGuardState;
  begin: (index: number) => void;
  end: () => void;
}

function SortableRow({ index, count, drag, guard, enabled, onCancelDrop, onScheduleDrop, onHold, detail, children }: {
  index: number; count: number; drag: Drag; guard: Guard; enabled: boolean;
  /** Moves with the row but sits outside its long-press detector (a task's inline subtasks). */
  detail?: ReactNode;
  onCancelDrop: () => void;
  onScheduleDrop: (from: number, to: number) => void;
  /** A long press released without moving: the row is not dragged, so the list can enter selection instead. */
  onHold?: () => void; children: ReactNode;
}) {
  const { colors, isDark } = useTheme();
  const { active, target, offset, heights, sizesRef } = drag;
  const scroll = useContext(SortScrollContext);
  const liftCard = useContext(SortLiftContext);
  /** The row's own view, measured at pick-up to place the list's frame in the finger's coordinates. */
  const rowRef = useRef<ViewInstance>(null);
  const edgeTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const pointer = useRef({ held: false, y: 0, startY: 0, translation: 0, startScroll: 0, maxTravel: 0 });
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
  /** The latest `onHold`, read at release (the gestures are built once, see below). */
  const holdRef = useRef(onHold);
  useEffect(() => {
    holdRef.current = onHold;
  });
  const trace = sortableTrace.log;
  /** The pending pick-up of a hold, and where its finger went down (window coordinates). */
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const downAt = useRef({ x: 0, y: 0 });
  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);

  const stopEdgeScroll = useCallback(() => {
    pointer.current.held = false;
    if (edgeTimer.current !== null) clearInterval(edgeTimer.current);
    edgeTimer.current = null;
    liftCard?.(false);
  }, [liftCard]);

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

  const moveRow = (distance: number) => {
    offset.set(distance);
    const slot = slotFor(sizesRef.current, index, count, distance);
    trace?.(`hold update row=${index} distance=${Math.round(distance)} slot=${slot} sizes=${sizesRef.current.map(Math.round).join('/')}`);
    if (slot !== slotRef.current) {
      slotRef.current = slot;
      haptic.tap();
      target.set(slot);
    }
  };

  const resetRow = (duration: number) => {
    isLifted.current = false;
    offset.set(withTiming(0, { duration }));
    active.set(-1);
    target.set(-1);
  };

  // Gesture builder methods register these handlers. Their refs are read only during touch events.
  // `runOnJS(true)`: every callback runs on the JS thread, so it may touch React state and refs directly.
  // Two ways to pick a row up, with the same handlers: a long press anywhere on the row (a hold released in place is
  // `onHold`), and an immediate drag from its `SortableHandle` (a release in place does nothing).
  /* eslint-disable react-hooks/refs */
  const buildPan = (viaHandle: boolean) => {
    const kind = viaHandle ? 'handle' : 'hold';
    // Only the gesture that picked the row up may move or release it (the other one is cancelled when it starts).
    const mine = () => owner.current === kind;
    const base = Gesture.Pan().enabled(enabled);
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
          if (!touch || event.numberOfTouches > 1) return;
          downAt.current = { x: touch.absoluteX, y: touch.absoluteY };
          holdTimer.current = setTimeout(() => {
            holdTimer.current = null;
            trace?.(`${kind} activate row=${index} t=${Date.now()}`);
            manager.activate();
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
        trace?.(`${kind} start row=${index} t=${Date.now()}`);
        owner.current = kind;
        onCancelDrop();
        haptic.medium();
        guard.begin(index);
        lockScroll();
        offset.set(0);
        target.set(index);
        slotRef.current = index;
        active.set(index);
        stopEdgeScroll();
        isLifted.current = true;
        pointer.current = {
          held: true, y: event.absoluteY, startY: event.absoluteY, translation: 0, startScroll: scroll?.metrics.current.y ?? 0, maxTravel: 0,
        };
        liftCard?.(true);
        trace?.(`lift card=${liftCard ? 'yes' : 'no'}`);
        // Edge auto-scroll. The list's visible frame is measured in window coordinates and moved into the finger's
        // (Gesture Handler's absolute coordinates, which on Android can differ from the window's by the status bar)
        // through the row itself: its top is at the finger's absolute y minus the finger's y within the row.
        const scrollView = scroll?.ref.current;
        const row = rowRef.current;
        if (!scrollView || !row) return;
        const fingerInRow = event.y;
        const fingerAbs = event.absoluteY;
        row.measureInWindow((_rx, rowTop) => {
          scrollView.measureInWindow((_x, top, _width, height) => {
            const shift = fingerAbs - fingerInRow - rowTop;
            const frame = { top: top + shift, bottom: top + height + shift };
            trace?.(`edge frame top=${Math.round(frame.top)} bottom=${Math.round(frame.bottom)} shift=${Math.round(shift)} max=${Math.round(scroll.metrics.current.max)}`);
            if (!pointer.current.held || !isLifted.current || height <= 0) return;
            edgeTimer.current = setInterval(() => {
              const { y, translation, startScroll, maxTravel } = pointer.current;
              // Not before the row has been moved: a row picked up inside a zone does not set the list off.
              if (maxTravel < HOLD_SLOP || !isLifted.current) return;
              const metrics = scroll.metrics.current;
              const step = edgeScrollStep(y, frame.top, frame.bottom);
              if (!step) return;
              const next = nextScroll(metrics.y, step, metrics.max);
              if (next === metrics.y) return;
              metrics.y = next;
              // Programmatic scrolling works while `scrollEnabled` is false; only the finger is ignored.
              scrollView.scrollTo({ y: next, animated: false });
              // The row stays under the finger while the list moves under it.
              moveRow(translation + next - startScroll);
            }, 16);
          });
        });
      })
      .onUpdate((event) => {
        if (!mine() || !isLifted.current) return;
        pointer.current.y = event.absoluteY;
        // Measured from where the finger was at pick-up, not from Pan's own translation: on Android that restarts at the
        // first move after a long-press activation, which left the row trailing the finger.
        const translation = event.absoluteY - pointer.current.startY;
        pointer.current.translation = translation;
        pointer.current.maxTravel = Math.max(pointer.current.maxTravel, travelOf(event.translationX, translation));
        moveRow(translation + (scroll ? scroll.metrics.current.y - pointer.current.startScroll : 0));
      })
      .onEnd((event, success) => {
        trace?.(`${kind} end row=${index} success=${success} mine=${mine()} dy=${Math.round(event.translationY)} t=${Date.now()}`);
        if (!mine()) return;
        stopEdgeScroll();
        unlockScroll();
        if (!isLifted.current) {
          guard.end();
          return;
        }
        onCancelDrop();
        const outcome = classifyRelease({
          success,
          maxTravel: Math.max(pointer.current.maxTravel, travelOf(event.translationX, event.translationY)),
          translationX: event.translationX,
          translationY: event.translationY,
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
        const slot = slotRef.current;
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
  const pan = useMemo(() => buildPan(false), [enabled, index, count, trace]);
  const handlePan = useMemo(() => buildPan(true), [enabled, index, count, trace]);
  /* eslint-enable react-hooks/exhaustive-deps, react-hooks/refs */

  const style = useAnimatedStyle(() => {
    const dragging = active.value;
    if (dragging === index) {
      return { transform: [{ translateY: offset.value }, { scale: withSpring(1.02) }], zIndex: 10, opacity: 0.97 };
    }
    let shift = 0;
    if (dragging !== -1) {
      const size = heights.value[dragging] ?? 0;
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
  const resting = {
    backgroundColor: 'transparent',
    borderRadius: 0,
    borderWidth: 0,
    borderColor: 'transparent',
    shadowOpacity: 0,
    elevation: 0,
  };
  const lifted = useAnimatedStyle(() => (active.value === index ? raised : resting));

  const measure = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (sizesRef.current[index] === height) return;
    sizesRef.current[index] = height;
    heights.set(sizesRef.current.slice());
  };

  return (
    <Animated.View onLayout={measure} style={[style, lifted]}>
      <SortableHandleContext.Provider value={handlePan}>
        <GestureDetector gesture={pan}>
          <View ref={rowRef} collapsable={false}>{children}</View>
        </GestureDetector>
      </SortableHandleContext.Provider>
      {detail}
    </Animated.View>
  );
}

/**
 * A vertical list whose rows can be picked up with a long press and dropped in a new order. A long press released
 * in place calls `onHold` instead (the task lists enter multi-select with it). Rows read the tap guard and the
 * drag state through `useSortableRow`.
 */
export function SortableList<T>({ items, keyOf, renderItem, renderDetail, onReorder, onHold, enabled = true }: {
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
  enabled?: boolean;
}) {
  const active = useSharedValue(-1);
  const target = useSharedValue(-1);
  const offset = useSharedValue(0);
  const heights = useSharedValue<number[]>([]);
  const sizesRef = useRef<number[]>([]);
  const drag: Drag = { active, target, offset, heights, sizesRef };
  const order = items.map(keyOf).join('|');
  const dropTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ items, onReorder });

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

  useEffect(() => {
    latest.current = { items, onReorder };
  });

  const cancelDrop = useCallback(() => {
    if (dropTimer.current) {
      clearTimeout(dropTimer.current);
      dropTimer.current = null;
    }
  }, []);

  useEffect(() => cancelDrop, [cancelDrop]);

  useEffect(() => {
    cancelDrop();
    // Rows now sit in their new slots; clear the transforms that got them there.
    active.set(-1);
    target.set(-1);
    offset.set(0);
  }, [order, active, target, offset, cancelDrop]);

  useEffect(() => {
    // Trim stale trailing measurements whenever items shrink.
    if (sizesRef.current.length > items.length) {
      sizesRef.current = sizesRef.current.slice(0, items.length);
      heights.set(sizesRef.current.slice());
    }
  }, [items.length, heights]);

  const scheduleDrop = useCallback((from: number, to: number) => {
    cancelDrop();
    dropTimer.current = setTimeout(() => {
      dropTimer.current = null;
      const { items: currentItems, onReorder: reorder } = latest.current;
      const next = moveItem(currentItems, from, to);
      // Reset drag state cleanly even if the caller rejects or no-ops the reorder.
      active.set(-1);
      target.set(-1);
      offset.set(0);
      if (next === currentItems) return;
      reorder(next.slice(), currentItems[from]);
    }, 150);
  }, [active, cancelDrop, offset, target]);

  return (
    <SortableRowContext.Provider value={rowState}>
      <View>
        {items.map((item, index) => (
          <SortableRow
            key={keyOf(item)} index={index} count={items.length} drag={drag} guard={guard} enabled={enabled}
            onCancelDrop={cancelDrop} onScheduleDrop={scheduleDrop}
            onHold={onHold ? () => onHold(item) : undefined} detail={renderDetail?.(item, index)}>
            {renderItem(item, index)}
          </SortableRow>
        ))}
      </View>
    </SortableRowContext.Provider>
  );
}
