import { createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useRef } from 'react';
import { type LayoutChangeEvent, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import { elevation, useTheme } from '@/theme';

export const SortScrollContext = createContext<{
  ref: RefObject<ScrollViewInstance | null>;
  metrics: RefObject<{ y: number; max: number }>;
} | null>(null);

interface Drag {
  /** Index being dragged, or -1 when idle. */
  active: SharedValue<number>;
  /** Slot the dragged row would land in if released now. */
  target: SharedValue<number>;
  offset: SharedValue<number>;
  heights: SharedValue<number[]>;
}

function SortableRow({ index, count, drag, enabled, onCancelDrop, onScheduleDrop, onHold, children }: {
  index: number; count: number; drag: Drag; enabled: boolean;
  onCancelDrop: () => void;
  onScheduleDrop: (from: number, to: number) => void;
  /** A long press released without moving: the row is not dragged, so it can offer a menu instead. */
  onHold?: () => void; children: ReactNode;
}) {
  const { colors, isDark } = useTheme();
  const { active, target, offset, heights } = drag;
  const scroll = useContext(SortScrollContext);
  const edgeTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const pointer = useRef({ held: false, y: 0, translation: 0, startScroll: 0 });
  const stopEdgeScroll = useCallback(() => {
    pointer.current.held = false;
    if (edgeTimer.current !== null) clearInterval(edgeTimer.current);
    edgeTimer.current = null;
  }, []);
  useEffect(() => stopEdgeScroll, [stopEdgeScroll]);

  const slotFor = (translation: number) => {
    // Walk outward from the row's own slot, crossing a neighbour once past its midpoint.
    const sizes = heights.get();
    let slot = index;
    let travelled = 0;
    if (translation > 0) {
      while (slot < count - 1 && translation > travelled + (sizes[slot + 1] ?? 0) / 2) travelled += sizes[++slot] ?? 0;
    } else {
      while (slot > 0 && -translation > travelled + (sizes[slot - 1] ?? 0) / 2) travelled += sizes[--slot] ?? 0;
    }
    return slot;
  };

  /** How far the dragged row travels to rest in `slot`. */
  const settle = (slot: number) => {
    const sizes = heights.get();
    let distance = 0;
    for (let i = index + 1; i <= slot; i++) distance += sizes[i] ?? 0;
    for (let i = slot; i < index; i++) distance -= sizes[i] ?? 0;
    return distance;
  };

  const moveRow = (distance: number) => {
    offset.set(distance);
    const slot = slotFor(distance);
    if (slot !== target.get()) {
      haptic.tap();
      target.set(slot);
    }
  };

  // Gesture builder methods register these handlers. Their refs are read only during touch events.
  /* eslint-disable react-hooks/refs */
  const pan = Gesture.Pan()
    .enabled(enabled)
    .activateAfterLongPress(280)
    .runOnJS(true)
    .onStart(event => {
      onCancelDrop();
      haptic.medium();
      offset.set(0);
      target.set(index);
      active.set(index);
      stopEdgeScroll();
      if (!scroll?.ref.current) return;
      pointer.current = { held: true, y: event.absoluteY, translation: 0, startScroll: scroll.metrics.current.y };
      scroll.ref.current.measureInWindow((_x, top, _width, height) => {
        if (!pointer.current.held || active.get() !== index || height <= 0) return;
        edgeTimer.current = setInterval(() => {
          const { y, translation, startScroll } = pointer.current;
          const margin = 48;
          const delta = y < top + margin ? -10 : y > top + height - margin ? 10 : 0;
          if (!delta || !translation || active.get() !== index) return;
          const metrics = scroll.metrics.current;
          const next = Math.max(0, Math.min(metrics.max, metrics.y + delta));
          if (next === metrics.y) return;
          metrics.y = next;
          scroll.ref.current?.scrollTo({ y: next, animated: false });
          moveRow(translation + next - startScroll);
        }, 32);
      });
    })
    .onUpdate((event) => {
      if (active.get() !== index) return;
      pointer.current.y = event.absoluteY;
      pointer.current.translation = event.translationY;
      moveRow(event.translationY + (scroll ? scroll.metrics.current.y - pointer.current.startScroll : 0));
    })
    .onEnd((event) => {
      stopEdgeScroll();
      if (active.get() !== index) return;
      onCancelDrop();
      if (onHold && Math.abs(event.translationY) < 8 && Math.abs(event.translationX) < 8) {
        offset.set(withTiming(0, { duration: 120 }));
        active.set(-1);
        target.set(-1);
        onHold();
        return;
      }
      const slot = target.get();
      offset.set(withTiming(settle(slot), { duration: 140 }));
      // Commit after the row has slid into its slot, so the list re-renders in place.
      onScheduleDrop(index, slot);
    })
    .onFinalize((_event, success) => {
      stopEdgeScroll();
      if (!success && active.get() === index) {
        onCancelDrop();
        offset.set(withTiming(0, { duration: 140 }));
        active.set(-1);
        target.set(-1);
      }
    });

  /* eslint-enable react-hooks/refs */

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
    if (heights.get()[index] === height) return;
    const next = heights.get().slice();
    next[index] = height;
    heights.set(next);
  };

  return (
    <GestureDetector gesture={pan}>
      <Animated.View onLayout={measure} style={[style, lifted]}>{children}</Animated.View>
    </GestureDetector>
  );
}

/** A vertical list whose rows can be picked up with a long press and dropped in a new order. */
export function SortableList<T>({ items, keyOf, renderItem, onReorder, onHold, enabled = true }: {
  items: T[];
  keyOf: (item: T) => string;
  renderItem: (item: T, index: number) => ReactNode;
  onReorder: (items: T[], moved: T) => void;
  /** Long press and release in place; long press and move still drags. */
  onHold?: (item: T) => void;
  enabled?: boolean;
}) {
  const active = useSharedValue(-1);
  const target = useSharedValue(-1);
  const offset = useSharedValue(0);
  const heights = useSharedValue<number[]>([]);
  const drag: Drag = { active, target, offset, heights };
  const order = items.map(keyOf).join('|');
  const dropTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ items, onReorder });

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
    const current = heights.get();
    if (current.length > items.length) {
      heights.set(current.slice(0, items.length));
    }
  }, [items.length, heights]);

  const scheduleDrop = useCallback((from: number, to: number) => {
    cancelDrop();
    dropTimer.current = setTimeout(() => {
      dropTimer.current = null;
      const { items: currentItems, onReorder: reorder } = latest.current;
      if (from === to || !currentItems[from] || to < 0 || to >= currentItems.length) {
        active.set(-1);
        target.set(-1);
        offset.set(0);
        return;
      }
      const next = currentItems.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      // Reset drag state cleanly even if the caller rejects or no-ops the reorder.
      active.set(-1);
      target.set(-1);
      offset.set(0);
      reorder(next, moved);
    }, 150);
  }, [active, cancelDrop, offset, target]);

  return (
    <View>
      {items.map((item, index) => (
        <SortableRow
          key={keyOf(item)} index={index} count={items.length} drag={drag} enabled={enabled}
          onCancelDrop={cancelDrop} onScheduleDrop={scheduleDrop}
          onHold={onHold ? () => onHold(item) : undefined}>
          {renderItem(item, index)}
        </SortableRow>
      ))}
    </View>
  );
}
