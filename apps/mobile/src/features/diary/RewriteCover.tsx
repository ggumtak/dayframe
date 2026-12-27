import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Chip, Txt } from '@/components/ui';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { radius, space, useMotion, useTheme } from '@/theme';

import { type RewriteEntry, rewriteId } from './rewrite';

type Sweep = { id: string; original: string; covering: boolean };

/** Only the mask moves. The live input beneath the transition always accepts touches. */
export function RedactionSweep({ covering, onEnd }: { covering: boolean; onEnd: () => void }) {
  const { colors } = useTheme();
  const width = useSharedValue(covering ? 0 : 1);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: width.value }] }));
  useEffect(() => {
    width.set(withTiming(covering ? 1 : 0, {
      duration: covering ? 400 : 200, easing: Easing.out(Easing.cubic),
    }, finished => {
      if (finished) scheduleOnRN(onEnd);
    }));
    return () => cancelAnimation(width);
  }, [covering, onEnd, width]);
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.mask,
    { backgroundColor: colors.redaction }, style]} />;
}

export function useRewriteCover(entries: RewriteEntry[]) {
  const { reduced } = useMotion();
  const { completionEffect } = usePersonalPrefs();
  const animate = !reduced && completionEffect !== 'off';
  const [revealed, setRevealed] = useState(() => new Map<string, string>());
  const [sweep, setSweep] = useState<Sweep | null>(null);
  // Never transfer permission to a replacement from sync or a version swap.
  const matches = (id: string, original: string) =>
    entries.some(item => rewriteId(item) === id && item.original === original);
  if (sweep && (!animate || !matches(sweep.id, sweep.original))) setSweep(null);
  if (revealed.size) {
    const kept = new Map([...revealed].filter(([id, original]) => matches(id, original)));
    if (kept.size !== revealed.size) setRevealed(kept);
  }

  const hide = useCallback(() => {
    setSweep(null);
    setRevealed(current => current.size ? new Map() : current);
  }, []);
  const endSweep = useCallback(() => {
    if (sweep) setSweep(current => current === sweep ? null : current);
  }, [sweep]);
  function cover(entry: RewriteEntry) {
    if (animate) setSweep({ id: rewriteId(entry), original: entry.original, covering: true });
  }
  function row(entry: RewriteEntry, number?: string) {
    const id = rewriteId(entry);
    const shown = revealed.get(id) === entry.original;
    const toggle = () => {
      const next = new Map(revealed);
      if (shown) next.delete(id);
      else next.set(id, entry.original);
      setRevealed(next);
      setSweep(!shown && animate ? { id, original: entry.original, covering: false } : null);
    };
    return <OriginalRow number={number} original={shown ? entry.original : undefined} onToggle={toggle}
      onEnd={sweep?.id === id && !sweep.covering ? endSweep : undefined} />;
  }
  return { hide, cover, row, endSweep, open: revealed.size > 0, covering: sweep?.covering ? sweep : null };
}

function OriginalRow({ number, original, onToggle, onEnd }: {
  number?: string;
  original?: string;
  onToggle: () => void;
  onEnd?: () => void;
}) {
  const { colors } = useTheme();
  const label = original ? '다시 가리기' : '원래 글 보기';
  return (
    <View style={styles.row}>
      {original ? (
        <View style={styles.original}>
          <Txt variant="small" tone="muted" style={styles.text}>{original}</Txt>
          {onEnd ? <RedactionSweep covering={false} onEnd={onEnd} /> : null}
        </View>
      ) : <View style={[styles.bar, { backgroundColor: colors.redaction, borderColor: colors.control }]} />}
      <Chip label={label} icon={original ? 'eye-off' : 'eye'} onPress={onToggle}
        accessibilityLabel={number && !original ? number + ' ' + label : label} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  bar: { flex: 1, alignSelf: 'center', height: 18, borderRadius: radius.sm / 2, borderWidth: 1 },
  original: { flex: 1, overflow: 'hidden', borderRadius: radius.sm / 2 },
  text: { lineHeight: 21, paddingVertical: space.xs },
  mask: { transformOrigin: 'left center' },
});
