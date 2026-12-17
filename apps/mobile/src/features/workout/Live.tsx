import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Txt } from '@/components/ui';
import { CARD_INSET, useTheme } from '@/theme';

import { Action, Link, styles } from './Controls';
import { adjust, clock, clocks, current, type Draft, type Rest } from './model';

function useNow(focused: boolean) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    if (!focused) return;
    const tick = () => set(Date.now());
    tick();
    const app = AppState.addEventListener('change', tick);
    const id = setInterval(tick, 500);
    return () => { app.remove(); clearInterval(id); };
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
  const spot = current(draft);
  const grouped = spot && spot.group.length > 1;
  const awake = focused && !stale;
  useEffect(() => {
    if (!awake || Platform.OS === 'web') return;
    const tag = 'dayframe-workout';
    const on = activateKeepAwakeAsync(tag).catch(() => {});
    return () => { void on.then(() => deactivateKeepAwake(tag)).catch(() => {}); };
  }, [awake]);
  const timer = draft.rest;
  return <View style={{ backgroundColor: colors.surface, paddingHorizontal: CARD_INSET, paddingTop: 6,
    paddingBottom: 6, gap: 3, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }}>
    <Txt accessible={false} aria-hidden onLayout={e => measure(e.nativeEvent.layout.height)}
      style={{ position: 'absolute', opacity: 0, lineHeight: 20 }}>가</Txt>
    <View key={scale} style={{ gap: 3 }}>
      <View style={styles.row}>
        <Txt variant="smallStrong" tone="accent" style={[styles.fill, limit(14, 17)]}>
          {grouped ? '슈퍼세트 ' + (spot.member + 1) + '/' + spot.group.length + ' · ' + (spot.round + 1) + '라운드' : '운동 중'}
        </Txt>
        <Txt variant="bodyStrong" tabular style={limit(17, 23)}>총 {clock(total)}</Txt>
      </View>
      <View style={styles.row} accessibilityLiveRegion="polite">
        <Txt variant="heading" style={[styles.fill, limit(22, 27)]} numberOfLines={2} adjustsFontSizeToFit>
          {spot?.exercise.name ?? (draft.blocks.length ? '모든 세트 완료' : '자유 운동')}
        </Txt>
        {spot && <Txt variant="heading" tone="accent" tabular style={limit(20, 24)}>{spot.round + 1}/{spot.exercise.sets.length}세트</Txt>}
      </View>
      {timer && rest ? <>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Txt variant="heading" tabular style={[limit(24, 28), { flexShrink: 1 }]}>휴식 {rest.elapsed}초</Txt>
          {rest.planned !== null && <Txt variant="bodyStrong" tone={rest.left ? 'muted' : 'accent'} tabular style={limit(18, 20)}>
            {rest.left ? clock(rest.left) + ' 남음' : compact ? '목표 ' + rest.planned + '초' : '+' + (rest.elapsed - rest.planned) + '초 초과'}
          </Txt>}
        </View>
        {!compact && <View style={[styles.row, { justifyContent: 'space-between' }]}>
          {rest.planned === null
            ? <Link text="+15초" label="휴식 15초 늘리기" run={() => change(adjust(timer, 15, Date.now()))} />
            : <>
              <Action icon="minus" label="휴식 15초 줄이기" run={() => change(adjust(timer, -15, Date.now()))} />
              <Txt tone="muted" style={limit(16, 19)} tabular>목표 {rest.planned}초</Txt>
              <Action icon="plus" label="휴식 15초 늘리기" run={() => change(adjust(timer, 15, Date.now()))} />
            </>}
          <Link text={scale > 1.4 ? '종료' : '건너뛰기'} label="건너뛰기" run={() => change(null)} />
        </View>}
      </> : <Txt tone="muted" variant="bodyStrong" maxFontSizeMultiplier={1.5}>휴식 아님</Txt>}
    </View>
    {stale && <Txt tone="muted" variant="small">마지막 세트 시각으로 저장할 수 있어요.</Txt>}
  </View>;
}
