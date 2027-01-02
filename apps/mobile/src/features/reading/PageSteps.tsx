import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { Button, Txt } from '@/components/ui';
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
 * `onUse`: this book was touched, so the screen keeps showing it.
 * `children`: the button below. While a page is typed it gives its place to 저장, so it can never run against that page.
 */
export function PageSteps({ owner, day, book, onUse, children }: {
  owner: string; day: string; book: ReadingBookPage; onUse: () => void; children?: ReactNode;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const narrow = width < 344 || fontScale > 1.2;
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
  const commit = (leaving = false) => {
    const page = take();
    if (typeof page === 'number') {
      // Another book may just have taken this place: it stays.
      if (!leaving) onUse();
      move(() => page);
      return;
    }
    setDraft(undefined);
    if (page === null) setError(c.bounds(lower, max));
  };
  const step = (by: number) => {
    haptic.light();
    const page = take();
    input.current?.blur();
    if (page === null) { setDraft(undefined); setError(c.bounds(lower, max)); return; }
    onUse();
    move(at => (page ?? at) + by);
  };

  // Android's Back closes the keys and leaves the cursor: that is the end of typing too. So is leaving the screen.
  const last = useRef(commit);
  useEffect(() => { last.current = commit; });
  useEffect(() => {
    const hidden = Keyboard.addListener('keyboardDidHide', () => input.current?.blur());
    return () => { hidden.remove(); last.current(true); };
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
  const page = <View style={[styles.page, { borderColor: draft === undefined ? colors.border : colors.accent }]}>
    <TextInput ref={input} accessibilityLabel={c.stepPage} value={draft ?? String(atDate)} maxLength={6}
      keyboardType="number-pad" returnKeyType="done" selectTextOnFocus selectionColor={colors.accent}
      onFocus={() => { setError(''); setDraft(String(atDate)); }}
      onChangeText={text => { typed.current = text; setDraft(text); }} onBlur={() => commit()}
      style={[type.bodyStrong, styles.input, { color: colors.text }]} />
    <Txt variant="small" tone="muted" style={styles.unit}>{c.unitPages}</Txt>
  </View>;
  // At a large text size, or on a very narrow screen, the page takes the line above instead of squeezing the steps.
  return <>
    <View style={s.group}>
      {narrow ? <View style={styles.line}>{page}</View> : null}
      <View style={styles.line}>
        {button(-10)}{button(-1)}{narrow ? null : page}{button(1)}{button(10)}
      </View>
      <Notice text={error} />
    </View>
    {draft !== undefined ? <Button label={c.save} onPress={() => input.current?.blur()} /> : children}
  </>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', gap: space.xs },
  step: { minWidth: 48, minHeight: 44, flexGrow: 1, flexBasis: 0, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  page: { minWidth: 76, minHeight: 44, flexGrow: 2, flexBasis: 0, borderRadius: radius.md, borderWidth: 1, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xs },
  // The number and its unit meet in the middle, whatever the number's length.
  input: { flex: 3, minWidth: 32, padding: 0, textAlign: 'right', fontVariant: ['tabular-nums'] },
  unit: { flex: 2, paddingLeft: 2 },
});
