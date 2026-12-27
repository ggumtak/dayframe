import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { MonthCalendar, type DayMark } from '@/components/MonthCalendar';
import { Button, Divider, EmptyState, Icon, IconButton, Sheet, Txt } from '@/components/ui';
import type { PlainDate } from '@/lib/dates';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { extractDiarySearchSnippet, formatDiaryDividerDate, parsePlainDate } from './model';

export function DiaryCalendarSheet({ visible, onClose, selected, today, dots, dotLabel, marks, onSelect, onToday }: {
  visible: boolean;
  onClose: () => void;
  selected: PlainDate;
  today: PlainDate;
  dots?: Set<string>;
  dotLabel: string;
  marks?: Map<string, DayMark>;
  onSelect: (day: PlainDate) => void;
  onToday?: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title="날짜 선택">
      {visible ? (
        <ScrollView style={{ flexShrink: 1 }}>
          <MonthCalendar initial={selected} selected={selected} today={today} max={today}
            dots={dots} dotA11y={() => ', ' + dotLabel} marks={marks} onSelect={onSelect} />
          {onToday ? <Button label="오늘로 이동" kind="secondary" icon="calendar"
            style={{ marginTop: space.md }} onPress={onToday} /> : null}
        </ScrollView>
      ) : null}
    </Sheet>
  );
}

type SearchProps = {
  today: PlainDate;
  kind: '일기' | '우정잉 일기';
  autoFocus?: boolean;
  archiveLine?: (date: string) => string | undefined;
  search: (query: string) => { date: string; content: string; id?: string }[];
  onSelect: (date: string, id?: string) => void;
};

export function DiarySearchSheet({ visible, onClose, ...props }: SearchProps & { visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={props.autoFocus === false ? '다시 쓴 글' : props.kind + ' 검색'}>
      {visible ? <DiarySearch {...props} /> : null}
    </Sheet>
  );
}

function DiarySearch({ today, kind, autoFocus = true, archiveLine, search, onSelect }: SearchProps) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const results = useMemo(() => search(query), [search, query]);
  const empty = kind === '일기' ? '저장된 일기가 아직 없어요.' : '아직 다시 쓴 글이 없어요.';
  const noMatch = kind === '일기' ? '일치하는 일기가 없어요.' : '일치하는 글이 없어요.';
  return (
    <>
      <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="search" size={16} color={colors.textFaint} />
        <TextInput value={query} onChangeText={setQuery} autoFocus={autoFocus}
          placeholder={kind === '일기' ? '검색어를 입력하세요' : '다시 쓴 글 검색'}
          placeholderTextColor={colors.textMuted} accessibilityLabel={kind === '일기' ? '일기 검색' : '다시 쓴 글 검색'}
          autoCorrect={false} autoComplete="off" importantForAutofill="no"
          style={[styles.searchInput, { color: colors.text }]} />
        {query ? <IconButton name="x" label="검색어 지우기" size={16} color={colors.textFaint}
          onPress={() => setQuery('')} style={{ width: 32, height: 32 }} /> : null}
      </View>
      <FlatList data={results} keyExtractor={item => item.id ? item.date + '/' + item.id : item.date} keyboardShouldPersistTaps="handled"
        style={{ maxHeight: Math.min(480, Math.round(height * (autoFocus ? 0.45 : 0.6))), flexGrow: 0 }}
        ItemSeparatorComponent={() => <Divider />}
        ListEmptyComponent={<EmptyState icon="book-open" title={query.trim() ? noMatch : empty} />}
        renderItem={({ item, index }) => {
          const date = parsePlainDate(item.date);
          const label = date ? formatDiaryDividerDate(date, today) : item.date;
          const line = !query.trim() && item.date !== results[index - 1]?.date ? archiveLine?.(item.date) : undefined;
          const snippet = extractDiarySearchSnippet(item.content, query);
          return (
            <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${kind} 열기`}
              accessibilityHint={(snippet.before + snippet.match + snippet.after).slice(0, 140)}
              onPress={() => onSelect(item.date, item.id)}
              style={({ pressed }) => [styles.result, pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="metaStrong" tone="accent" tabular>{label}</Txt>
              {line ? <Txt variant="small" tone="muted">{line}</Txt> : null}
              <Txt variant="small" numberOfLines={3} style={{ lineHeight: 20 }}>
                {snippet.before}
                {snippet.match ? (
                  <Text style={{ backgroundColor: colors.accentSoft, color: colors.accentText, fontWeight: '700' }}>
                    {snippet.match}
                  </Text>
                ) : null}
                {snippet.after}
              </Txt>
            </Pressable>
          );
        }} />
    </>
  );
}

const styles = StyleSheet.create({
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md,
    paddingHorizontal: space.md, minHeight: 44, marginBottom: space.md,
  },
  searchInput: { flex: 1, fontFamily, fontSize: 15, paddingVertical: space.sm },
  result: { paddingVertical: space.md, gap: space.xs, borderRadius: radius.sm },
});
