import { type ReactNode, useEffect } from 'react';
import { Linking, Pressable, type StyleProp, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { Button, Icon, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useMotion, useTheme } from '@/theme';

import { voiceCopy, voiceNotes } from './copy';
import { copySpoken, useVoiceState, voice } from './useVoice';
import type { VoiceTarget } from './voice';

const SIZE = 48;
/** The end of long speech is what matters while speaking. */
const tail = (words: string) => words.length > 90 ? '…' + words.slice(-90) : words;

function tap(target: VoiceTarget) {
  haptic.light();
  void voice?.toggle(target);
}

/** Starts and ends speaking into a box. Draws nothing where the phone cannot do it. */
export function VoiceButton({ target, disabled, style }: { target: VoiceTarget; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const phase = useVoiceState(target, (state) => state.phase);
  const canDownload = useVoiceState(target, (state) => state.canDownload);
  const listening = phase === 'listening';
  const on = phase === 'starting' || listening || phase === 'finishing';
  // What is on can always be stopped.
  const off = phase === 'finishing' || (!!disabled && !on);
  const beat = useSharedValue(0);
  useEffect(() => {
    if (!listening || reduced) return;
    beat.set(withRepeat(withTiming(1, { duration: 1100 }), -1, true));
    return () => {
      cancelAnimation(beat);
      beat.set(0);
    };
  }, [beat, listening, reduced]);
  const ring = useAnimatedStyle(() => ({ opacity: 0.55 - beat.value * 0.45, transform: [{ scale: 1 + beat.value * 0.14 }] }));
  if (!voice || phase === null) return null;
  const { accept, decline, download } = voice;
  return (
    <>
      <View style={[styles.box, style]}>
        {listening ? (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ring, { borderColor: colors.accent }, ring]} />
        ) : null}
        <Pressable
          accessibilityRole="button" accessibilityLabel={on ? voiceCopy.stop : voiceCopy.start}
          accessibilityState={{ disabled: off, busy: phase === 'starting' || phase === 'finishing', selected: listening }}
          disabled={off} onPress={() => tap(target)}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: on ? colors.accent : pressed ? colors.border : colors.surfaceMuted, opacity: off ? 0.5 : pressed ? 0.85 : 1 },
          ]}>
          <Icon name={on ? 'square' : 'mic'} size={on ? 18 : 21} color={on ? colors.onAccent : colors.text} />
        </Pressable>
      </View>
      <Sheet visible={phase === 'asking'} onClose={decline} title={voiceCopy.notice.title}>
        <Txt tone="muted" style={styles.notice}>{voiceCopy.notice.body}</Txt>
        <View style={styles.choices}>
          <Button label={voiceCopy.notice.ok} onPress={accept} />
          {canDownload ? <Button kind="secondary" label={voiceCopy.notice.download} onPress={() => void download()} /> : null}
          <Button kind="ghost" label={voiceCopy.notice.cancel} onPress={decline} />
        </View>
      </Sheet>
    </>
  );
}

/**
 * One line for the box: the words as they come, then what happened to them. Takes no room while there is nothing to say.
 * `children` are shown under the words while somebody speaks. `stop`: the button scrolls, so it can be stopped here too.
 */
export function VoiceStrip({ target, stop, style, children }: { target: VoiceTarget; stop?: boolean; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const state = useVoiceState(target, (now) => now);
  if (!voice || !state || state.phase === 'asking') return null;
  const { phase, shown, holding, note, rest, canUndo, over, tidy } = state;
  const { undo, download, other, insertNow } = voice;
  const status = holding ? voiceCopy.holding : phase === 'starting' ? voiceCopy.starting : phase === 'listening' ? voiceCopy.listening : phase === 'finishing' ? voiceCopy.finishing
    : tidy ? voiceCopy.tidy[tidy] : note ? voiceNotes[note] : canUndo || over ? voiceCopy.placed : '';
  if (!status) return null;
  const back = canUndo ? [{ label: voiceCopy.undo, run: () => void undo() }]
    : over ? [{ label: voiceCopy.copyBefore, run: () => void copySpoken(over) }] : [];
  const actions: { label: string; run: () => void }[] = holding ? [{ label: voiceCopy.insertNow, run: insertNow }]
    : phase !== 'idle' ? []
      : rest ? [{ label: voiceCopy.copy, run: () => void copySpoken(rest) }, ...back]
      : tidy === 'tidy' || tidy === 'raw' ? [
        { label: tidy === 'tidy' ? voiceCopy.tidy.toRaw : voiceCopy.tidy.toTidy, run: () => void other() },
        { label: voiceCopy.tidy.remove, run: () => void undo() },
      ]
        : back.length ? back
          : note === 'blocked' ? [{ label: voiceCopy.settings, run: () => void Linking.openSettings().catch(() => {}) }]
            : note === 'noKoreanYet' ? [{ label: voiceCopy.download, run: () => void download() }] : [];
  const stacked = actions.length > 1 && width / fontScale < 340;
  return (
    <View style={[styles.strip, { backgroundColor: phase === 'idle' ? colors.surfaceMuted : colors.accentSoft }, stacked && styles.stacked, style]}>
      <View style={[styles.words, stacked && styles.whole]}>
        {/* Read out as it changes. The words are not: the phone would hear itself. */}
        <Txt variant="small" tone={phase === 'idle' ? 'default' : 'accent'} accessibilityLiveRegion="polite">{status}</Txt>
        {shown ? <Txt variant="body" accessibilityLiveRegion="none">{tail(shown)}</Txt> : null}
        {phase === 'starting' || phase === 'listening' ? children : null}
      </View>
      {stop && (phase === 'starting' || phase === 'listening') ? (
        <Pressable accessibilityRole="button" accessibilityLabel={voiceCopy.stop} onPress={() => tap(target)}
          style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
          <Icon name="square" size={18} color={colors.accent} />
        </Pressable>
      ) : null}
      {actions.length ? (
        <View style={styles.actions}>
          {actions.map((action) => (
            <Pressable key={action.label} accessibilityRole="button" onPress={() => { haptic.tap(); action.run(); }}
              style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
              <Txt variant="smallStrong" tone="accent">{action.label}</Txt>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: SIZE, height: SIZE },
  button: { width: SIZE, height: SIZE, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  ring: { borderRadius: radius.md, borderWidth: 3 },
  notice: { marginBottom: space.md },
  choices: { gap: space.sm },
  strip: { minHeight: SIZE, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingLeft: space.md },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 0 },
  whole: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', paddingBottom: 0 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingVertical: space.sm, paddingRight: space.sm, gap: 2 },
  actions: { flexDirection: 'row', marginLeft: 'auto' },
  action: { minWidth: SIZE, minHeight: SIZE, paddingHorizontal: space.md, alignItems: 'center', justifyContent: 'center' },
});
