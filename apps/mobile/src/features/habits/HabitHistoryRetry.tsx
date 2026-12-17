import { Pressable } from 'react-native';

import { Txt } from '@/components/ui';
import { retryHabitHistory } from '@/data/habits';
import { space } from '@/theme';

export function HabitHistoryRetry({ details }: { details: ReadonlyMap<string, { logsFailed?: boolean }> }) {
  const failed = [...details].filter(([, entry]) => entry.logsFailed);
  if (!failed.length) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => {
      for (const [id] of failed) void retryHabitHistory(id);
    }} style={{ paddingHorizontal: space.md, minHeight: 48, justifyContent: 'center' }}>
      <Txt variant="small" tone="muted">습관 기록을 불러오지 못했어요. <Txt variant="smallStrong" tone="accent">다시 시도</Txt></Txt>
    </Pressable>
  );
}
