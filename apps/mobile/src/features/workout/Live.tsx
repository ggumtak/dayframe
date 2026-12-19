import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { ProgressBar, Txt } from '@/components/ui';
import { CARD_INSET, radius, useTheme } from '@/theme';

import { Action, styles } from './Controls';
import { adjust, clock, clocks, current, type Draft, type Rest } from './model';

function useNow(focused: boolean) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    if (!focused) return;
    const tick = () => set(Date.now());
    tick();
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = (state: string) => {
      clearInterval(timer);
      if (state === 'active') {
        tick();
        timer = setInterval(tick, 500);
      }
    };
    const app = AppState.addEventListener('change', update);
    update(AppState.currentState ?? 'active');
    return () => { app.remove(); clearInterval(timer); };
  }, [focused]);
  return now;
}

export function Live({ draft, focused, change, compact }: {
  draft: Draft; focused: boolean; change: (rest: Rest | null) => void; compact: boolean;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const [line, measure] = useState(20);
  // Browser text zoom and system font scale need not match.
  const scale = Math.max(fontScale, line / 20);
  const limit = (size: number, max: number) => {
    const fontSize = Math.min(size, max * Math.min(width / 320, 1.18) / scale);
    return { fontSize, lineHeight: Math.ceil(fontSize * 1.32) };
  };
  const now = useNow(focused);
  const { total, rest, stale } = clocks(draft, now);
  const spot = useMemo(() => current(draft), [draft]);
  const progress = useMemo(() => {
    let done = 0, count = 0;
    for (const group of draft.blocks) for (const ex of group) for (const set of ex.sets) {
      count++;
      if (set.done) done++;
    }
    return count ? done / count : 0;
  }, [draft.blocks]);
  const grouped = spot && spot.group.length > 1;
  const awake = focused && !stale;
  useEffect(() => {
    if (!awake || Platform.OS === 'web') return;
    const tag = 'dayframe-workout';
    const on = activateKeepAwakeAsync(tag).catch(() => {});
    return () => { void on.then(() => deactivateKeepAwake(tag)).catch(() => {}); };
  }, [awake]);
  const timer = draft.rest;
  const remaining = !rest ? '' : rest.left === null ? clock(rest.elapsed)
    : rest.left === 0 ? '+' + clock(rest.elapsed - (rest.planned ?? 0)) : clock(rest.left);
  return <View style={{ backgroundColor: colors.surface, paddingHorizontal: CARD_INSET, paddingVertical: 8,
    borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }}>
    <Txt accessible={false} aria-hidden onLayout={e => measure(e.nativeEvent.layout.height)}
      style={{ position: 'absolute', opacity: 0, lineHeight: 20 }}>가</Txt>
    <View key={scale} style={{ gap: 4 }}>
      <View style={styles.row} accessibilityLiveRegion="polite">
        <Txt variant="heading" style={[styles.fill, limit(21, 24)]} numberOfLines={2} adjustsFontSizeToFit>
          {spot?.exercise.name ?? (draft.blocks.length ? '모든 세트 완료' : '자유 운동')}
        </Txt>
        {spot && <Txt variant="bodyStrong" tabular style={limit(17, 19)}>{spot.round + 1}/{spot.exercise.sets.length} 세트</Txt>}
      </View>
      <View style={[styles.row, { gap: 10 }]}>
        {grouped && <Txt variant="smallStrong" tone="muted" style={limit(13, 14)}>
          슈퍼세트 {spot.member + 1}/{spot.group.length} · {spot.round + 1}라운드
        </Txt>}
        <View style={styles.fill}><ProgressBar value={progress} height={4} /></View>
        <Txt variant="section" tone="muted" tabular style={limit(14, 16)}>총 {clock(total)}</Txt>
      </View>
      {timer && rest && <View style={[styles.row, { gap: 8 }]}>
        <View style={[styles.fill, compact && styles.row]}>
          <Txt variant="display" tone="accent" tabular numberOfLines={1} adjustsFontSizeToFit
            style={[limit(compact ? 28 : 40, remaining.length > 5 ? 29 : 39), { flexShrink: 1 }]}>{remaining}</Txt>
          <Txt variant="smallStrong" tone="muted" tabular style={limit(13, 15)}>
            {rest.left === null ? '휴식' : '휴식 ' + rest.elapsed + '초'}
          </Txt>
        </View>
        {!compact && <>
          {(rest.left === null ? [15] : [-15, 15]).map(delta =>
            <Pressable key={delta} accessibilityRole="button" accessibilityLabel={'휴식 15초 ' + (delta > 0 ? '늘리기' : '줄이기')}
              onPress={() => change(adjust(timer, delta, Date.now()))}
              style={({ pressed }) => [styles.action, { minWidth: 50, backgroundColor: pressed ? colors.border : colors.surfaceMuted, borderRadius: radius.lg }]}>
              <Txt variant="bodyStrong" tabular style={limit(17, 18)}>{delta > 0 ? '+15' : '−15'}</Txt>
            </Pressable>)}
          <Action icon="skip-forward" label="건너뛰기" run={() => change(null)} />
        </>}
      </View>}
    </View>
    {stale && <Txt tone="muted" variant="small">마지막 세트 시각으로 저장할 수 있어요.</Txt>}
  </View>;
}
