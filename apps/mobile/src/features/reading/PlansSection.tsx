import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, View } from 'react-native';

import { Card, Icon, ProgressBar, Txt } from '@/components/ui';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { space, useTheme } from '@/theme';

import * as c from './copy';
import { s } from './parts';
import { useReading } from './useReading';

// This section is independent of the practice journal, including its loading
// and recovery states. Future plan cards can share the same section.
export const PlansSection = memo(function PlansSection({ owner }: { owner: string }) {
  const { colors } = useTheme();
  const day = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const state = useReading(owner, day);
  const summary = state.view?.summary;
  const detail = state.protected ? c.protectedTitle : state.oversized ? c.tooLarge : state.failed ? c.loadError : !state.view ? c.loading
    : state.view.conflicts.length ? c.review : !summary ? c.summaryEmpty
      : summary.target ? (summary.left ? c.toGo(summary.left) : c.todayDone) : c.status[summary.status];
  return <Card style={{ paddingVertical: space.md }}>
    <Txt variant="eyebrow" tone="muted" accessibilityRole="header">{c.plans}</Txt>
    <Pressable accessibilityRole="button" accessibilityLabel={c.open} onPress={() => router.push('/reading')}
      style={({ pressed }) => [s.row, { minHeight: 52, opacity: pressed ? 0.7 : 1 }]}>
      <Icon name="book-open" size={20} color={colors.accentText} />
      <View style={[s.flex, s.tight]}>
        <Txt variant="bodyStrong">{c.reading}</Txt>
        <Txt variant="small" tone="muted" numberOfLines={2}>{detail}</Txt>
      </View>
      {summary ? <Txt variant="smallStrong" tabular>{c.quota(summary.finishedBookIds.length, summary.goal.targetBooks)}</Txt> : null}
      <Icon name="chevron-right" color={colors.textFaint} size={17} />
    </Pressable>
    {summary ? <ProgressBar value={summary.finishedBookIds.length / summary.goal.targetBooks} height={3} /> : null}
  </Card>;
});
