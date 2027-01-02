import { router } from 'expo-router';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Card, Icon, Txt } from '@/components/ui';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { useTheme } from '@/theme';

import * as c from './copy';
import { CurrentBook } from './CurrentBook';
import { s } from './parts';
import { useReading } from './useReading';

// This section is independent of the practice journal, including its loading
// and recovery states. The page of the book being read moves right here; the rest is one tap away.
export const PlansSection = memo(function PlansSection({ owner }: { owner: string }) {
  const { colors } = useTheme();
  const day = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const state = useReading(owner, day);
  const { view } = state;
  const summary = view?.summary;
  const [picked, pick] = useState<string>();
  const book = view && !view.conflicts.length ? view.active.find(page => page.id === picked) ?? view.recent ?? view.active[0] : undefined;
  const detail = state.protected ? c.protectedTitle : state.oversized ? c.tooLarge : state.failed ? c.loadError : !view ? c.loading
    : view.conflicts.length ? c.review : !summary ? c.summaryEmpty : c.status[summary.status];
  return <Card style={s.stack}>
    <Pressable accessibilityRole="button" accessibilityLabel={c.open} onPress={() => router.push('/reading')}
      style={({ pressed }) => [s.row, { minHeight: 48, opacity: pressed ? 0.7 : 1 }]}>
      <Icon name="book-open" size={20} color={colors.accentText} />
      <View style={[s.flex, s.tight]}>
        <Txt variant="bodyStrong" numberOfLines={2}>{book ? book.edition.head.value.title : c.reading}</Txt>
        {book ? null : <Txt variant="small" tone="muted" numberOfLines={2}>{detail}</Txt>}
      </View>
      <Icon name="chevron-right" color={colors.textFaint} size={17} />
    </Pressable>
    {book ? <CurrentBook owner={owner} view={view!} book={book} onUse={() => pick(book.id)} /> : null}
  </Card>;
});
