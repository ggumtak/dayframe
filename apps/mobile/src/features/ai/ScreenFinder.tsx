import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Icon, IconButton, Sheet, Txt } from '@/components/ui';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { type GuideEntry, guideMatches, guideRoute } from './appGuide';

export function openGuide(item: GuideEntry) {
  const today = item.id === 'dayReview' ? logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString() : undefined;
  router.navigate(guideRoute(item, today) as never);
}

/** One screen: where it is, its name and, unless `brief`, what it does. */
export function GuideRow({ item, brief, last, onPress }: { item: GuideEntry; brief?: boolean; last?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={item.title + ' 화면 열기'}
      accessibilityHint={item.location + '. ' + item.description} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', gap: space.md, alignItems: 'center', paddingVertical: space.md,
        borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderColor: colors.border, opacity: pressed ? 0.6 : 1 })}>
      <Icon name={item.icon} size={19} color={colors.accentText} />
      <View style={{ flex: 1, gap: 3 }}>
        <Txt variant="meta" tone="muted">{item.location}</Txt>
        <Txt variant="bodyStrong">{item.title}</Txt>
        {brief ? null : <Txt variant="small" tone="muted">{item.description}</Txt>}
      </View>
      <Icon name="chevron-right" color={colors.textMuted} size={16} />
    </Pressable>
  );
}

/** A local directory. Looking up a screen never sends a request or changes the tab bar. */
export function ScreenFinder({ guide }: { guide: GuideEntry[] }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const matches = guideMatches(guide, query);
  const go = (item: GuideEntry) => {
    setOpen(false);
    openGuide(item);
  };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="화면 찾기" onPress={() => { setQuery(''); setOpen(true); }}
        style={({ pressed }) => ({ flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: space.md,
          minHeight: 40, backgroundColor: colors.accentSoft, borderRadius: radius.md, opacity: pressed ? 0.65 : 1 })}>
        <Icon name="search" color={colors.accentText} size={15} />
        <Txt variant="smallStrong" tone="accent">화면 찾기</Txt>
      </Pressable>
      <Sheet title="화면 찾기" visible={open} onClose={() => setOpen(false)}>
        <View style={{ backgroundColor: colors.surfaceMuted, gap: space.sm, flexDirection: 'row', alignItems: 'center',
          paddingHorizontal: space.md, borderRadius: radius.md, marginBottom: space.sm }}>
          <Icon name="search" color={colors.textMuted} size={18} />
          <TextInput accessibilityLabel="기능 또는 설정 검색" placeholder="탭, 기능, 설정 이름" placeholderTextColor={colors.textFaint}
            value={query} onChangeText={setQuery} autoCorrect={false} returnKeyType="search"
            onSubmitEditing={() => { if (matches.length === 1) go(matches[0]); }}
            style={[{ flex: 1, color: colors.text, fontFamily, fontSize: 16, minHeight: 46 },
              Platform.select({ web: { outlineStyle: 'none' } as object, default: {} })]} />
          {query ? <IconButton name="x" label="검색어 지우기" onPress={() => setQuery('')} /> : null}
        </View>
        {matches.length === 0 ? <Txt tone="muted" style={{ paddingVertical: space.xl }}>일치하는 기능이 없습니다.</Txt> : null}
        {matches.map(item => <GuideRow key={item.id} item={item} onPress={() => go(item)} />)}
      </Sheet>
    </>
  );
}
