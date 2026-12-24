import { router } from 'expo-router';
import { type RefObject, useMemo } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { Divider, Icon, type IconName, SectionCard, Txt } from '@/components/ui';
import { type CollectionSection, isCollection, SECTION_OPTIONS } from '@/features/diary/sections';
import { useWishes } from '@/features/growth/controls';
import { insights } from '@/features/insights/store';
import { useAddShortcut } from '@/features/keyboard';
import * as noteCopy from '@/features/notes/copy';
import { liveNotes } from '@/features/notes/list';
import { openNewNote } from '@/features/notes/open';
import { useNotes } from '@/features/notes/useNotes';
import { CARD_GAP, space, useTheme } from '@/theme';

import { noteLines, noteTime } from '../../../../../packages/shared/notes';
import { title as searchTitle } from './copy';

const ICONS: Record<CollectionSection, IconName> = { insight: 'sun', bucket: 'star', note: 'edit-3' };
const NOTEBOOKS = SECTION_OPTIONS.flatMap(({ value, label }) => (isCollection(value) ? [{ value, label }] : []));
const write = () => openNewNote();

function BoxRow({ icon, label, date, line, onPress }: { icon: IconName; label: string; date?: string; line?: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[label, date, line].filter(Boolean).join(', ')} onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={20} color={colors.textMuted} />
      <View style={styles.text}>
        <View style={styles.head}>
          <Txt variant="bodyStrong" numberOfLines={1} style={styles.name}>{label}</Txt>
          {date ? <Txt variant="meta" tone="muted" tabular>{date}</Txt> : null}
        </View>
        {line ? <Txt variant="small" tone="muted" numberOfLines={1}>{line}</Txt> : null}
      </View>
      <Icon name="chevron-right" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

/** 기록 → 노트함: the notebooks that are not on the strip, each with its latest line. It only reads. */
export function NoteBox({ owner, scrollRef, focused, onOpen }: {
  owner: string; scrollRef: RefObject<ScrollViewInstance | null>; focused: boolean; onOpen: (section: CollectionSection) => void;
}) {
  const list = insights.useValue();
  const { wishes } = useWishes(owner);
  const { book } = useNotes(owner);
  useAddShortcut(write, { enabled: focused });
  const latest = useMemo((): Record<CollectionSection, { line: string; at?: number } | undefined> => {
    const insight = list.reduce<(typeof list)[number] | undefined>((last, item) => (!last || item.createdAt > last.createdAt ? item : last), undefined);
    const note = book && liveNotes(book)[0];
    const lines = note && noteLines(note);
    const wish = wishes?.find(item => !item.done);
    return {
      insight: insight && { line: insight.text, at: Date.parse(insight.createdAt) },
      note: note && { line: lines?.heading || noteCopy.blank, at: noteTime(note) },
      bucket: wish && { line: wish.title },
    };
  }, [list, wishes, book]);
  return (
    <ScrollView ref={scrollRef} contentContainerStyle={styles.content}>
      <SectionCard>
        {NOTEBOOKS.map(({ value, label }, i) => {
          const last = latest[value], line = last?.line.trim().split('\n')[0];
          const date = last?.at ? noteCopy.date(last.at) : '';
          return (
            <View key={value}>
              {i ? <Divider style={styles.line} /> : null}
              <BoxRow icon={ICONS[value]} {...{ label, date, line }} onPress={() => onOpen(value)} />
            </View>
          );
        })}
      </SectionCard>
      <SectionCard>
        <BoxRow icon="search" label={searchTitle} onPress={() => router.push('/records-search')} />
      </SectionCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: CARD_GAP, paddingTop: space.sm, paddingBottom: space.xxl },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.lg, paddingVertical: space.md },
  text: { flex: 1, minWidth: 0, gap: space.xs },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
  name: { flexShrink: 1 },
  line: { marginLeft: space.lg + 20 + space.md },
});
