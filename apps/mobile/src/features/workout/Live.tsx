import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { type ReactNode, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, ProgressBar, Txt } from '@/components/ui';
import { CARD_INSET, radius, useTheme } from '@/theme';

import { Action, styles } from './Controls';
import { copy } from './program/copy';
import { adjust, clock, clocks, type current, type Draft, type Rest } from './model';

function useNow(focused: boolean) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    if (!focused) return;
    const tick = () => set(Date.now());
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = (state: string) => {
      clearInterval(timer);
      if (state === 'active') {
        tick();
        timer = setInterval(tick, 1000);
      }
    };
    const app = AppState.addEventListener('change', update);
    update(AppState.currentState ?? 'active');
    return () => { app.remove(); clearInterval(timer); };
  }, [focused]);
  return now;
}

export function Live({ draft, focused, change, compact, padOpen, back, finish, spot, counts, warmups, rating, program }: {
  warmups?: ReadonlySet<string>; rating?: ReactNode; program?: boolean;
  draft: Draft; focused: boolean; change: (rest: Rest | null) => void; compact: boolean; padOpen: boolean;
  spot: ReturnType<typeof current>; counts: { done: number; count: number };
  back: () => void; finish: () => void;
}) {
  const { colors } = useTheme();
  const { width, height, fontScale } = useWindowDimensions();
  const [line, measure] = useState(20);
  // Browser text zoom and system font scale need not match.
  const scale = Math.max(fontScale, line / 20);
  const limit = (size: number, max: number) => {
    const fontSize = Math.min(size, max * Math.min(width / 320, 1.18) / scale);
    return { fontSize, lineHeight: Math.ceil(fontSize * 1.32) };
  };
  const now = useNow(focused);
  // A check can land between ticks. Never display an extra second at start.
  const { total, rest, stale } = clocks(draft, Math.max(now, draft.rest?.start ?? 0));
  const grouped = spot && spot.memberCount > 1;
  const work = spot && (warmups?.size ? spot.exercise.sets.filter(s => !warmups.has(s.id)) : spot.exercise.sets);
  const awake = focused && !stale;
  useEffect(() => {
    if (!awake || Platform.OS === 'web') return;
    const tag = 'dayframe-workout';
    const on = activateKeepAwakeAsync(tag).catch(() => {});
    return () => { void on.then(() => deactivateKeepAwake(tag)).catch(() => {}); };
  }, [awake]);
  const timer = draft.rest;
  const short = height < 540 && (padOpen || width >= 480);
  const combined = short && !!timer;
  const remaining = !rest ? '' : rest.left === null ? clock(rest.elapsed)
    : rest.left === 0 ? '+' + clock(rest.elapsed - (rest.planned ?? 0)) : clock(rest.left);
  const restBar = timer && rest && <View style={[styles.row, { gap: 6 }, combined && styles.fill,
    combined && width >= 480 && { minWidth: 260 }]}>
    <View key={String(compact)} style={[styles.fill, compact && styles.row]}>
      {compact && !combined && <Icon name="clock" size={16} color={colors.accentText} />}
      <Txt variant="display" tone="accent" tabular numberOfLines={1} adjustsFontSizeToFit
        accessibilityLabel={'휴식 ' + remaining}
        style={[limit(compact ? 22 : 32, compact ? (remaining.length > 5 ? 18 : 24) : remaining.length > 5 ? 29 : 34),
          { flexShrink: 1 }]}>{remaining}</Txt>
      {!compact && <Txt variant="smallStrong" tone="muted" tabular style={limit(13, 15)}>
        {rest.left === null ? '휴식' : '휴식 ' + rest.elapsed + '초'}
      </Txt>}
    </View>
    {(rest.left === null ? [15] : [-15, 15]).map(delta =>
      <Pressable key={delta} accessibilityRole="button" accessibilityLabel={'휴식 15초 ' + (delta > 0 ? '늘리기' : '줄이기')}
        onPointerDown={e => { if (Platform.OS === 'web') e.preventDefault(); }}
        onPress={() => change(adjust(timer, delta, Date.now()))}
        style={({ pressed }) => [styles.action, { minWidth: 50, backgroundColor: pressed ? colors.border : colors.surfaceMuted, borderRadius: radius.lg }]}>
        <Txt variant="bodyStrong" tabular style={limit(17, 18)}>{delta > 0 ? '+15' : '−15'}</Txt>
      </Pressable>)}
    <Pressable accessibilityRole="button" accessibilityLabel="건너뛰기"
      onPointerDown={e => { if (Platform.OS === 'web') e.preventDefault(); }}
      onPress={() => change(null)} style={styles.action}>
      <Icon name="skip-forward" size={20} color={colors.textMuted} />
    </Pressable>
  </View>;
  return <View style={{ backgroundColor: colors.surface, paddingHorizontal: CARD_INSET, paddingVertical: short ? 0 : 6,
    borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }}>
    <Txt accessible={false} aria-hidden onLayout={e => measure(e.nativeEvent.layout.height)}
      style={{ position: 'absolute', opacity: 0, lineHeight: 20 }}>가</Txt>
    <View key={scale} style={{ gap: 4 }}>
      <View style={[styles.row, { marginLeft: -8, gap: 8 }]}>
        <Action icon="arrow-left" label="뒤로" run={back} />
        {(!combined || width >= 560) && <Txt variant="appBar" accessibilityRole="header"
          style={[styles.fill, program ? limit(16, 17) : limit(20, 21)]} numberOfLines={program ? 2 : 1}>
          {program ? copy.liveTitle(draft.name) : draft.name}
        </Txt>}
        {combined ? restBar : <Txt variant="title" tabular style={limit(27, total >= 6000 ? 20 : 26)}>{clock(total)}</Txt>}
        {(!combined || width >= 480) && <Pressable accessibilityRole="button" accessibilityLabel="종료" onPress={finish}
          style={({ pressed }) => [styles.action, { paddingHorizontal: 14, borderRadius: radius.pill,
            backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
          <Txt variant="bodyStrong" style={limit(15, 17)}>종료</Txt>
        </Pressable>}
      </View>
      {(!compact || height >= 700) && <View style={[styles.row, { gap: 8, paddingBottom: 3 }]} accessibilityLiveRegion="polite">
        <Txt variant="smallStrong" tone="muted" style={[limit(13, 15), styles.fill]} numberOfLines={1}>
          {spot ? '전체 ' + counts.done + '/' + counts.count + ' 완료' : draft.blocks.length ? '모든 세트 완료' : '운동을 추가해 주세요'}
        </Txt>
        {spot && work && !grouped && !warmups?.has(spot.set.id) && <Txt variant="smallStrong" tone="muted" tabular style={limit(13, 15)}>
          {work.indexOf(spot.set) + 1}/{work.length} 세트
        </Txt>}
        {grouped && <Txt variant="smallStrong" tone="accent" style={limit(13, 14)}>
          슈퍼세트 {spot.member + 1}/{spot.memberCount} · {spot.round + 1}라운드
        </Txt>}
      </View>}
      {!short && <ProgressBar value={counts.count ? counts.done / counts.count : 0} height={3} />}
      {!combined && restBar}
      {!compact && rating}
    </View>
    {stale && !compact && <Txt tone="muted" variant="small">마지막 세트 시각으로 저장할 수 있어요.</Txt>}
  </View>;
}
