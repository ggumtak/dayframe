import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, type TextInputInstance, View } from 'react-native';

import { Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, type, useTheme } from '@/theme';

import * as c from './copy';
import { bookProgress, type ReadingBookPage, READING_LIMITS } from './model';
import { ReadingChanged } from './state';
import { Notice, s } from './parts';
import { moveReading } from './useReading';

/**
 * The bookmark, moved where it stands: four steps and the page itself, which takes a number. Every tap is saved by
 * itself and counts from the saved page, so quick taps add up. An opposite tap takes one back.
 */
export function PageSteps({ owner, day, book }: { owner: string; day: string; book: ReadingBookPage }) {
  const { colors } = useTheme();
  const { atDate, lower, upper } = bookProgress(book, day);
  const max = upper ?? READING_LIMITS.pages;
  const input = useRef<TextInputInstance>(null);
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  // What is typed and not yet on its way to the disk.
  const typed = useRef<string | undefined>(undefined);
  const { id } = book;

  const move = (to: (at: number) => number) => {
    setError('');
    moveReading(owner, day, id, to).catch(e => {
      setError(e instanceof RangeError ? c.limitError : e instanceof ReadingChanged ? c.stepStale : c.saveError);
    }).finally(() => { if (typed.current === undefined) setDraft(undefined); });
  };
  /** The typed page, once. Undefined when nothing was typed, null when it is no page of this book. */
  const take = () => {
    const text = typed.current?.trim();
    typed.current = undefined;
    if (!text) return undefined;
    const page = /^\d{1,6}$/.test(text) ? Number(text) : -1;
    return page >= lower && page <= max ? page : null;
  };
  const commit = () => {
    const page = take();
    if (typeof page === 'number') { move(() => page); return; }
    setDraft(undefined);
    if (page === null) setError(c.bounds(lower, max));
  };
  const step = (by: number) => {
    haptic.light();
    const page = take();
    input.current?.blur();
    if (page === null) { setDraft(undefined); setError(c.bounds(lower, max)); return; }
    move(at => (page ?? at) + by);
  };

  // Android's Back closes the keys and leaves the cursor: that is the end of typing too. So is leaving the screen.
  const last = useRef(commit);
  useEffect(() => { last.current = commit; });
  useEffect(() => {
    const hidden = Keyboard.addListener('keyboardDidHide', () => input.current?.blur());
    return () => { hidden.remove(); last.current(); };
  }, []);

  const button = (by: number) => {
    const off = draft === undefined && (by < 0 ? atDate <= lower : atDate >= max);
    return <Pressable key={by} accessibilityRole="button" accessibilityLabel={c.stepLabel(by)} disabled={off}
      accessibilityState={{ disabled: off }} onPress={() => step(by)} style={({ pressed }) => [styles.step, {
        backgroundColor: pressed ? colors.border : colors.surfaceMuted, opacity: off ? 0.4 : 1,
      }]}>
      <Txt variant="bodyStrong" tabular>{c.stepFace(by)}</Txt>
    </Pressable>;
  };
  return <View style={s.group}>
    <View style={styles.line}>
      {button(-10)}{button(-1)}
      <View style={[styles.page, { borderColor: draft === undefined ? colors.border : colors.accent }]}>
        <TextInput ref={input} accessibilityLabel={c.stepPage} value={draft ?? String(atDate)} maxLength={6}
          keyboardType="number-pad" returnKeyType="done" selectTextOnFocus selectionColor={colors.accent}
          onFocus={() => { setError(''); setDraft(String(atDate)); }}
          onChangeText={text => { typed.current = text; setDraft(text); }} onBlur={commit}
          style={[type.bodyStrong, styles.input, { color: colors.text }]} />
        <Txt variant="small" tone="muted" style={styles.unit}>{c.unitPages}</Txt>
      </View>
      {button(1)}{button(10)}
    </View>
    <Notice text={error} />
  </View>;
}

const styles = StyleSheet.create({
  // At a large text size the page takes a line of its own instead of squeezing the steps.
  line: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  step: { minWidth: 48, minHeight: 44, flexGrow: 1, flexBasis: 0, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  page: { minWidth: 76, minHeight: 44, flexGrow: 2, flexBasis: 0, borderRadius: radius.md, borderWidth: 1, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xs },
  // The number and its unit meet in the middle, whatever the number's length.
  input: { flex: 3, minWidth: 32, padding: 0, textAlign: 'right', fontVariant: ['tabular-nums'] },
  unit: { flex: 2, paddingLeft: 2 },
});
