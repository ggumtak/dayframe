import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, ProgressBar, Txt } from '@/components/ui';
import { CARD_INSET, radius, useTheme } from '@/theme';

import { Action, styles } from './Controls';
import { adjust, clock, clocks, type Draft, type Rest } from './model';
import { copy } from './program/copy';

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

export function Live({ draft, focused, change, compact, padOpen, back, finish, left, counts, program }: {
  program?: boolean;
  draft: Draft; focused: boolean; change: (rest: (now: Rest) => Rest | null) => void; compact: boolean; padOpen: boolean;
  /** A set is still open. */
  left: boolean; counts: { done: number; count: number };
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
  // A program names its workout 구간 1 · 3주차 · 1일차. The day comes first, the block goes with the count.
  const names = program ? draft.name.split(' · ') : [];
  const [title, block] = names.length > 1 ? [names.slice(1).join(' · '), names[0]] : [draft.name];
  const progress = left ? counts.done + '/' + counts.count + '세트' : draft.blocks.length ? '모든 세트 완료' : '운동을 추가해 주세요';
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
  // A rest can end between two seconds of its own count.
  const remaining = !rest ? '' : rest.left === null ? clock(rest.elapsed)
    : rest.left === 0 ? '+' + clock(Math.max(0, rest.elapsed - (rest.planned ?? 0))) : clock(rest.left);
  const step = (delta: number) => ({
    accessibilityRole: 'button' as const, accessibilityLabel: '휴식 5초 ' + (delta > 0 ? '늘리기' : '줄이기'),
    onPointerDown: (e: { preventDefault(): void }) => { if (Platform.OS === 'web') e.preventDefault(); },
    onPress: () => change(rest => adjust(rest, delta, Date.now())),
  });
  const steps = rest?.left === null ? [5] : [-5, 5];
  // Resting and not typing: the time left is the largest thing on the screen, over three equal keys.
  const restBlock = timer && rest && <View style={{ gap: 4, paddingBottom: 4 }}>
    <View style={[styles.row, { gap: 10 }]}>
      <Txt variant="display" tone="accent" tabular numberOfLines={1} accessibilityLabel={'휴식 ' + remaining}
        style={[limit(52, 54), { flexShrink: 0 }]}>{remaining}</Txt>
      <Txt variant="small" tone="muted" tabular style={[limit(13, 15), styles.fill]}>
        {rest.left === null ? '휴식' : '휴식\n' + rest.elapsed + '초 지남'}
      </Txt>
    </View>
    <View style={[styles.row, { gap: 6 }]}>
      {steps.map(delta => <Pressable key={delta} {...step(delta)}
        style={({ pressed }) => [styles.action, styles.fill, { backgroundColor: pressed ? colors.border : colors.surfaceMuted, borderRadius: radius.lg }]}>
        <Txt variant="bodyStrong" tabular style={limit(17, 20)}>{delta > 0 ? '+5초' : '−5초'}</Txt>
      </Pressable>)}
      <Pressable accessibilityRole="button" accessibilityLabel={copy.skip} onPress={() => change(() => null)}
        style={({ pressed }) => [styles.action, styles.fill, { backgroundColor: pressed ? colors.border : colors.surfaceMuted, borderRadius: radius.lg }]}>
        <Txt variant="bodyStrong" numberOfLines={1} style={limit(15, 18)}>{copy.skip}</Txt>
      </Pressable>
    </View>
  </View>;
  const restBar = timer && rest && <View style={[styles.row, { gap: 6 }, combined && styles.fill,
    combined && width >= 480 && { minWidth: 260 }]}>
    <View key={String(compact)} style={[styles.fill, styles.row, { gap: 6 }]}>
      {!combined && <Icon name="clock" size={16} color={colors.accentText} />}
      <Txt variant="display" tone="accent" tabular numberOfLines={1}
        accessibilityLabel={'휴식 ' + remaining}
        style={[limit(22, remaining.length > 5 ? 18 : 24),
          { flexShrink: 0 }]}>{remaining}</Txt>
    </View>
    {steps.map(delta =>
      <Pressable key={delta} {...step(delta)}
        style={({ pressed }) => [styles.action, { minWidth: 50, backgroundColor: pressed ? colors.border : colors.surfaceMuted, borderRadius: radius.lg }]}>
        <Txt variant="bodyStrong" tabular style={limit(17, 18)}>{delta > 0 ? '+5초' : '−5초'}</Txt>
      </Pressable>)}
    <Pressable accessibilityRole="button" accessibilityLabel="건너뛰기"
      onPointerDown={e => { if (Platform.OS === 'web') e.preventDefault(); }}
      onPress={() => change(() => null)} style={styles.action}>
      <Icon name="skip-forward" size={20} color={colors.textMuted} />
    </Pressable>
  </View>;
  return <View style={{ backgroundColor: colors.surface, paddingHorizontal: CARD_INSET, paddingVertical: short ? 0 : 4,
    borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }}>
    <Txt accessible={false} aria-hidden onLayout={e => measure(e.nativeEvent.layout.height)}
      style={{ position: 'absolute', opacity: 0, lineHeight: 20 }}>가</Txt>
    <View key={scale} style={{ gap: 4 }}>
      <View style={[styles.row, { marginLeft: -8, gap: 8 }]}>
        <Action icon="arrow-left" label="뒤로" run={back} />
        {(!combined || width >= 560) && <View style={styles.fill}>
          <Txt variant="appBar" accessibilityRole="header" style={limit(18, 20)} numberOfLines={1}>{title}</Txt>
          <Txt variant="smallStrong" tone="muted" tabular style={limit(13, 15)} numberOfLines={1} accessibilityLiveRegion="polite">
            {[progress, block].filter(Boolean).join(' · ')}
          </Txt>
        </View>}
        {combined ? restBar : <Txt variant="title" tabular style={limit(24, total >= 6000 ? 20 : 25)}>{clock(total)}</Txt>}
        {(!combined || width >= 480) && <Pressable accessibilityRole="button" accessibilityLabel="마치기" onPress={finish}
          style={({ pressed }) => [styles.action, { paddingHorizontal: 14, borderRadius: radius.pill,
            backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
          <Txt variant="bodyStrong" style={limit(15, 17)}>마치기</Txt>
        </Pressable>}
      </View>
      {!short && <ProgressBar value={counts.count ? counts.done / counts.count : 0} height={3} />}
      {!combined && (compact ? restBar : restBlock)}
    </View>
    {stale && !compact && <Txt tone="muted" variant="small">마지막 세트 시간으로 저장할 수 있어요.</Txt>}
  </View>;
}
