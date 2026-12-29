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
import { space } from '@/theme';

import { chooseDictation, dictationAllowed, readDictationChoice, useDictationChoice } from './dictationChoice';

/** A smaller model dropped words that mattered. */
const MODEL: AiModelId = 'claude-sonnet-5-6';

/** Takes the filler out of what was said in 관찰일기. Sends those words only, and only with a key and the switch on. */
export function useDictationTidy() {
  const { hasKey } = useAiKeyStatus();
  return useCallback(async () => !hasKey || !await readDictationChoice() ? null : async (spoken: string, signal: AbortSignal) => {
    if (!dictationAllowed()) return '';
    const { data } = await runAi({
      feature: 'diaryDictation', system: DIARY_DICTATION_SYSTEM, user: diaryDictationUser(spoken), schema: diaryDictationSchema(),
      effort: 'medium', signal, modelOverride: MODEL,
    });
    return data.text;
  }, [hasKey]);
}

/** Shown while speaking, before anything is sent. It says where the words go. */
export function DictationTidySwitch() {
  const { hasKey } = useAiKeyStatus();
  const on = useDictationChoice();
  if (!hasKey) return null;
  const { ask } = voiceCopy.tidy;
  return (
    <Pressable
      accessibilityRole="switch" accessibilityLabel={ask} accessibilityState={{ checked: on }} style={styles.row}
      onPress={() => {
        haptic.tap();
        chooseDictation(!on);
      }}>
      <Txt variant="small" style={styles.label}>{ask}</Txt>
      <AppSwitch label={ask} value={on} onValueChange={chooseDictation} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  label: { flex: 1 },
});
