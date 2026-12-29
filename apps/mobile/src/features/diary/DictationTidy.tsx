import { useCallback } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { AppSwitch, Txt } from '@/components/ui';
import { runAi } from '@/features/ai/client';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import type { AiModelId } from '@/features/ai/models';
import { DIARY_DICTATION_SYSTEM, diaryDictationUser } from '@/features/ai/prompts';
import { diaryDictationSchema } from '@/features/ai/schemas';
import { voiceCopy } from '@/features/voice/copy';
import { haptic } from '@/lib/haptics';
import { createLocalStore } from '@/lib/localStore';
import { space } from '@/theme';

/** A smaller model dropped words that mattered. */
const MODEL: AiModelId = 'claude-sonnet-5-6';
/** Of this phone, like the key itself. */
const wanted = createLocalStore<boolean>({ key: 'dayframe-voice-tidy', initial: true, parse: (raw) => raw !== 'false' });

/** Takes the filler out of what was said in 관찰일기. Sends those words only, and only with a key and the switch on. */
export function useDictationTidy() {
  const { hasKey } = useAiKeyStatus();
  const read = wanted.useHydrated();
  const on = wanted.useValue() && read && hasKey;
  return useCallback((spoken: string, signal: AbortSignal) => on ? runAi({
    feature: 'diaryDictation', system: DIARY_DICTATION_SYSTEM, user: diaryDictationUser(spoken), schema: diaryDictationSchema(),
    effort: 'medium', signal, modelOverride: MODEL,
  }).then(({ data }) => data.text) : null, [on]);
}

/** Shown while speaking, before anything is sent. It says where the words go. */
export function DictationTidySwitch() {
  const { hasKey } = useAiKeyStatus();
  const on = wanted.useValue();
  if (!hasKey) return null;
  const { ask } = voiceCopy.tidy;
  return (
    <Pressable
      accessibilityRole="switch" accessibilityLabel={ask} accessibilityState={{ checked: on }} style={styles.row}
      onPress={() => {
        haptic.tap();
        wanted.set(!on);
      }}>
      <Txt variant="small" style={styles.label}>{ask}</Txt>
      <AppSwitch label={ask} value={on} onValueChange={wanted.set} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  label: { flex: 1 },
});
