import { useLocalSearchParams } from 'expo-router';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { ScrollView, type ScrollViewInstance, type ScrollViewProps, StyleSheet, View, type ViewInstance } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { radius, space, useMotion, useTheme } from '@/theme';

const SHOWN_MS = 2400;

interface SpotTarget { name: string; found: (row: ViewInstance) => void }
const SpotContext = createContext<SpotTarget | null>(null);

/**
 * The scroll view of a settings page. Opened from 설정's search with `spot` (the name of a row or group on the page),
 * it brings that one into view once; any other opening is an ordinary scroll view.
 */
export function SpotScroll({ children, ...props }: ScrollViewProps) {
  const { spot } = useLocalSearchParams<{ spot?: string }>();
  const scroll = useRef<ScrollViewInstance>(null);
  // The owner's own scrolling always wins: a row that shows up late does not pull the page away.
  const settled = useRef(false);
  const found = useCallback((row: ViewInstance) => {
    if (settled.current) return;
    scroll.current?.measureInWindow((_x: number, top: number, _w: number, height: number) => {
      row.measureInWindow((_rx, y, _rw, rowHeight) => {
        if (settled.current || !height) return;
        settled.current = true;
        if (y + rowHeight > top + height) scroll.current?.scrollTo({ y: Math.max(0, y - top - height * 0.25), animated: false });
      });
    });
  }, []);
  const dragged = useCallback(() => { settled.current = true; }, []);
  const target = useMemo(() => (typeof spot === 'string' && spot ? { name: spot, found } : null), [spot, found]);
  return (
    <SpotContext.Provider value={target}>
      <ScrollView {...props} ref={scroll} onScrollBeginDrag={dragged}>
        {children}
      </ScrollView>
    </SpotContext.Provider>
  );
}

/** A row (or, with `group`, a whole card) that search can lead to. Drawn as is unless it is the one that was looked for. */
export function Spot({ name, group, children }: { name?: string; group?: boolean; children: ReactNode }) {
  const target = useContext(SpotContext);
  if (!target || !name || target.name !== name) return children;
  return <FoundSpot found={target.found} group={group}>{children}</FoundSpot>;
}

function FoundSpot({ found, group, children }: { found: SpotTarget['found']; group?: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const row = useRef<ViewInstance>(null);
  const shown = useSharedValue(1);
  useEffect(() => {
    // Never skipped: with the phone's animations off it still has to be seen, and then simply goes.
    const never = { reduceMotion: ReduceMotion.Never };
    shown.value = withDelay(SHOWN_MS, withTiming(0, { duration: reduced ? 0 : 600, ...never }), never.reduceMotion);
  }, [shown, reduced]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const mark = (
    <Animated.View pointerEvents="none" style={[styles.mark, group
      ? { borderColor: colors.accent, borderWidth: 2, borderRadius: radius.card }
      : [styles.rowMark, { backgroundColor: colors.accentSoft }], fade]} />
  );
  return (
    <View ref={row} onLayout={() => { if (row.current) found(row.current); }}>
      {group ? null : mark}
      {children}
      {group ? mark : null}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  // As wide as a pressed row.
  rowMark: { left: -space.sm, right: -space.sm, borderRadius: radius.sm },
});
