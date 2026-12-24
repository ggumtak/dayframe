import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Card, Chip, Icon, IconButton, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { useUnsaved } from '@/lib/useUnsaved';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { addBreakIdea, BREAK_IDEA_SAMPLES, breakIdeas, removeBreakIdea, restoreBreakIdea } from './store';

// What was ticked off, by break key, so leaving the tab or extending the break keeps the ticks.
const tickedByBreak = new Map<string | number, string[]>();

/** 집중 during a break: the list of things to do on it, each ticked off with a tap. */
export function BreakIdeasCard({ restEndsAt, breakKey }: { restEndsAt: number; breakKey?: string | number }) {
  const { colors } = useTheme();
  const list = breakIdeas.useValue();
  const [editing, setEditing] = useState(false);
  const key = breakKey ?? restEndsAt;
  // The parent keys this card by the break identifier, so a new break starts with a clean list.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(tickedByBreak.get(key) ?? []));
  const toggle = (id: string) => {
    const next = new Set(ticked);
    if (next.has(id)) next.delete(id); else next.add(id);
    tickedByBreak.clear();
    tickedByBreak.set(key, [...next]);
    setTicked(next);
  };
  return (
    <Card style={{ alignSelf: 'stretch', gap: space.xs }}>
      <View style={styles.head}>
        <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ flex: 1 }}>쉬는 시간에 할 것</Txt>
        <IconButton name="edit-2" label="쉬는 시간 목록 편집" size={16} color={colors.textMuted} onPress={() => setEditing(true)} />
      </View>
      {list.map((item) => {
        const done = ticked.has(item.id);
        return (
          <Pressable
            key={item.id} accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={item.text}
            onPress={() => {
              haptic.tap();
              toggle(item.id);
            }}
            style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name={done ? 'check-circle' : 'circle'} size={19} color={done ? colors.accent : colors.control} />
            <Txt variant="body" tone={done ? 'muted' : undefined} style={{ flex: 1, textDecorationLine: done ? 'line-through' : 'none' }}>
              {item.text}
            </Txt>
          </Pressable>
        );
      })}
      {list.length ? null : (
        <Button label="목록 만들기" kind="ghost" onPress={() => setEditing(true)} />
      )}
      <BreakIdeasSheet visible={editing} onClose={() => setEditing(false)} />
    </Card>
  );
}

/** Adds and removes the things to do on a break. */
export function BreakIdeasSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const list = breakIdeas.useValue();
  const [draft, setDraft] = useState('');
  useUnsaved(!!draft.trim());
  const maxBodyHeight = Math.max(220, Math.round(windowHeight * 0.62));
  const add = (text: string) => {
    if (!text.trim()) return;
    haptic.tap();
    addBreakIdea(text);
    setDraft('');
  };
  const samples = BREAK_IDEA_SAMPLES.filter((sample) => !list.some((item) => item.text === sample));
  return (
    <Sheet visible={visible} onClose={onClose} title="쉬는 시간에 할 것">
      <ScrollView
        style={{ maxHeight: maxBodyHeight }}
        contentContainerStyle={{ gap: space.md, paddingBottom: space.xs }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {list.map((item, index) => (
          <View key={item.id} style={styles.row}>
            <Txt variant="body" style={{ flex: 1 }}>{item.text}</Txt>
            <IconButton name="x" label={`${item.text} 지우기`} size={16} color={colors.textMuted} onPress={() => {
              const removed = removeBreakIdea(item.id);
              if (removed) showToast('지웠어요.', { actionLabel: '실행 취소', onAction: () => restoreBreakIdea(removed, index) });
            }} />
          </View>
        ))}
        <View style={styles.addRow}>
          <TextInput
            value={draft} onChangeText={setDraft} onSubmitEditing={() => add(draft)} submitBehavior="submit" returnKeyType="done"
            placeholder="예: 물 한 잔" placeholderTextColor={colors.textFaint} accessibilityLabel="쉬는 시간에 할 것 입력" maxLength={120}
            style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
          <Button label="추가" kind="secondary" disabled={!draft.trim()} onPress={() => add(draft)} style={styles.compact} />
        </View>
        {samples.length ? (
          <View style={styles.samples}>
            {samples.map((sample) => <Chip key={sample} icon="plus" label={sample} onPress={() => add(sample)} />)}
          </View>
        ) : null}
      </ScrollView>
      <Button label="완료" kind="ghost" onPress={onClose} style={{ marginTop: space.xs }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 40 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  input: { flex: 1, minHeight: 44, borderRadius: radius.md, paddingHorizontal: space.md, fontFamily, fontSize: 15 },
  compact: { minHeight: 44, paddingHorizontal: space.lg },
  samples: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
