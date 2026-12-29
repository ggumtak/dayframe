import { type ReactNode, useRef } from 'react';
import { StyleSheet, type TextInputInstance, View } from 'react-native';

import { useVoice, voice } from '@/features/voice/useVoice';
import type { VoiceTarget } from '@/features/voice/voice';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { space } from '@/theme';

/**
 * One microphone for all boxes of a draft: it speaks into the box used last, else into the first empty one. Each box gets
 * `box(name)`, and its new text counts only when `late` says no: then it is no word for a text that was replaced meanwhile.
 */
export function useDraftVoice<Name extends string>(names: readonly Name[], value: Record<Name, string>, of: string) {
  const inputs = useRef<Partial<Record<Name, TextInputInstance | null>>>({});
  const used = useRef<Name>(undefined), into = useRef<Name>(undefined);
  const speech = useVoice(() => {
    into.current = used.current ?? names.find(name => !value[name].trim()) ?? names[0];
    return inputs.current[into.current] ?? null;
  }, { of });
  return {
    speech,
    box: (name: Name) => ({
      ref: (input: TextInputInstance | null) => { inputs.current[name] = input; },
      onFocus: () => { used.current = name; },
    }),
    late: (name: Name, text: string) => name === into.current && !!voice?.typed(speech, text),
  };
}

/** The bottom of such a page: what the microphone hears, then the microphone beside the page's own button. */
export function VoiceFooter({ speech, saving, children }: { speech: VoiceTarget; saving: boolean; children: ReactNode }) {
  return (
    <>
      <VoiceStrip target={speech} />
      <View style={styles.row}>
        <VoiceButton target={speech} disabled={saving} />
        <View style={styles.fill}>{children}</View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fill: { flex: 1 },
});
