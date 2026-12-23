import { type Href, router } from 'expo-router';
import { memo, useDeferredValue, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputInstance, View } from 'react-native';

import { EmptySearch } from '@/components/art';
import { Button, Divider, EMPTY_ART, EmptyState, Header, Icon, IconButton, Loading, safeBack, Screen, SectionCard, Txt } from '@/components/ui';
import { useScreenFocused } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { programSnapshot, workoutSnapshot } from '@/features/sync/storage';
import { programDraft } from '@/features/workout/program/state';
import { liveOf } from '@/features/workout/state';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, formatDate, Temporal } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { CARD_GAP, fontFamily, radius, space, useTheme } from '@/theme';

import * as c from './copy';
import { findRecords, RECORD_KINDS, type RecordItem, type RecordKind, recordSnippet, recordWords, shownText } from './find';
import { useRecords } from './useRecords';

const FIRST = 4;
const STEP = 30;

/** The running workout fills its whole tab, so an old one has no place to open until it is finished. */
function working(owner: string) {
  const book = workoutSnapshot(owner), programs = programSnapshot(owner);
  try { return !!(book && liveOf(book)) || !!(programs && programDraft(programs)); }
  catch { return true; }
}

function dayOf(when: string | number, today: string) {
  const day = typeof when === 'string' ? Temporal.PlainDate.from(when)
    : Temporal.Instant.fromEpochMilliseconds(when).toZonedDateTimeISO(deviceTimeZone()).toPlainDate();
  return formatDate(day, Temporal.PlainDate.from(today));
}

const RecordRow = memo(function RecordRow({ row, words, today, open }: {
  row: RecordItem; words: readonly string[]; today: string; open: (row: RecordItem) => void;
}) {
  const { colors } = useTheme();
  const meta = [row.when === undefined ? '' : dayOf(row.when, today), row.note].filter(Boolean).join(' · ');
  const text = shownText(row, words);
  const marked = (value: string) => recordSnippet(value, words).map((piece, i) => piece.hit
    ? <Text key={i} style={{ backgroundColor: colors.accentSoft, color: colors.accentText, fontWeight: '700' }}>{piece.text}</Text>
    : piece.text);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[meta, row.title, text.slice(0, 80)].filter(Boolean).join(', ')}
      onPress={() => open(row)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      {meta ? <Txt variant="meta" tone="muted" tabular>{meta}</Txt> : null}
      {row.title ? <Txt variant="bodyStrong" numberOfLines={2}>{marked(row.title)}</Txt> : null}
      {text ? <Txt variant="small" numberOfLines={3} style={{ lineHeight: 20 }}>{marked(text)}</Txt> : null}
    </Pressable>
  );
});

const Group = memo(function Group({ kind, rows, words, today, open }: {
  kind: RecordKind; rows: readonly RecordItem[]; words: readonly string[]; today: string; open: (row: RecordItem) => void;
}) {
  const [limit, more] = useState(FIRST);
  const name = c.kindNames[kind], rest = rows.length - limit;
  return (
    <SectionCard title={name} count={rows.length}>
      {rows.slice(0, limit).map((row, i) => (
        <View key={row.id}>
          {i ? <Divider style={styles.line} /> : null}
          <RecordRow {...{ row, words, today, open }} />
        </View>
      ))}
      {rest > 0 ? <Button kind="ghost" label={c.more(name, rest)} onPress={() => more(limit + STEP)} /> : null}
    </SectionCard>
  );
});

/** Every kind of writing in one list, grouped by kind. An opened result comes back here, with the words still in place. */
export function RecordsSearch({ owner, initial }: { owner: string; initial: string }) {
  const { colors } = useTheme();
  const focused = useScreenFocused();
  const input = useRef<TextInputInstance>(null);
  const [query, setQuery] = useState(initial);
  // The field follows the keyboard at once; the list catches up when the phone has time.
  const settled = useDeferredValue(query);
  const { rows, failed, loading } = useRecords(owner, focused);
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const words = useMemo(() => recordWords(settled), [settled]);
  const found = useMemo(() => RECORD_KINDS.flatMap(kind => {
    const list = findRecords(rows[kind], words);
    return list.length ? [{ kind, list }] : [];
  }), [rows, words]);
  const open = useMemo(() => (row: RecordItem) => {
    if (row.kind === 'workout' && working(owner)) return showToast(c.busy, { why: 'blocked' });
    router.push({ pathname: row.to.pathname, params: { ...row.to.params, from: 'search', at: String(Date.now()) } } as Href);
  }, [owner]);

  return (
    <Screen>
      <Header title={c.title} left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      <View style={[styles.field, { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="search" size={18} color={colors.textMuted} />
        <TextInput ref={input} value={query} onChangeText={setQuery} autoFocus={!initial} placeholder={c.placeholder}
          placeholderTextColor={colors.textMuted} accessibilityLabel="검색어" returnKeyType="search" autoCorrect={false}
          autoComplete="off" importantForAutofill="no"
          style={[styles.input, { color: colors.text }, Platform.select({ web: { outlineStyle: 'none' } as object, default: {} })]} />
        {query ? <IconButton name="x" label="검색어 지우기" size={18} color={colors.textMuted}
          onPress={() => { setQuery(''); input.current?.focus(); }} /> : null}
      </View>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.list}>
          {!words.length ? <Txt variant="small" tone="muted" style={styles.about}>{c.about}</Txt> : <>
            {found.map(({ kind, list }) => <Group key={kind} {...{ kind, words, today, open }} rows={list} />)}
            {loading ? <Loading /> : !found.length ? <EmptyState icon="search" art={<EmptySearch size={EMPTY_ART} />} title={c.none} /> : null}
            {failed.length ? <Txt variant="small" tone="muted" style={styles.about}>
              {failed.map(kind => c.kindNames[kind]).join(' · ') + ' ' + c.unread}
            </Txt> : null}
          </>}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingLeft: space.md, marginHorizontal: space.md,
    marginBottom: space.md, minHeight: 48 },
  input: { flex: 1, minWidth: 0, fontFamily, fontSize: 15, paddingVertical: 10 },
  list: { gap: CARD_GAP, paddingBottom: space.xxl * 2 },
  about: { paddingHorizontal: space.lg },
  row: { minHeight: 48, justifyContent: 'center', gap: space.xs, paddingHorizontal: space.lg, paddingVertical: space.md },
  line: { marginLeft: space.lg, marginRight: space.lg },
});
