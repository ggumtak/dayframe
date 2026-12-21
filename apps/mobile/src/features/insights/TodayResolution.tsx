import { memo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Button, Icon, Row, Sheet, Txt } from '@/components/ui';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { CARD_GAP, CARD_INSET, fontFamily, radius, space, type, useTheme } from '@/theme';

import { activeResolution, type Insight, MAX_INSIGHT_CHARS, sortInsights } from './model';
import { createResolution, insights, setResolution, updateInsight } from './store';

const readActive = () => activeResolution(insights.get());

// Never subscribe the list or its task rows. Only mount the full picker while in use.
export const TodayResolution = memo(function TodayResolution() {
  const item = useSyncExternalStore(insights.subscribe, readActive, readActive);
  return item ? <ResolutionCard key={item.id} item={item} /> : null;
});

type Panel = 'actions' | 'edit' | 'replace';

function ResolutionCard({ item }: { item: Insight }) {
  const { colors } = useTheme();
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`하루의 다짐: ${item.text}`}
        onPress={() => setPanel('actions')}
        style={({ pressed }) => [styles.card, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
        <View style={styles.heading}>
          <Txt variant="caption" tone="muted">하루의 다짐</Txt>
          <Icon name="edit-2" size={14} color={colors.textMuted} />
        </View>
        <Txt variant="taskTitle" numberOfLines={3}>{item.text}</Txt>
      </Pressable>
      <Sheet visible={panel !== null} onClose={close}
        title={panel === 'replace' ? '새 다짐으로 바꾸기' : panel === 'edit' ? '다짐 수정' : '하루의 다짐'}>
        {panel === 'actions' ? (
          <>
            <Row icon="edit-2" label="수정" onPress={() => setPanel('edit')} />
            <Row icon="repeat" label="새 다짐으로 바꾸기" onPress={() => setPanel('replace')} />
            <Row icon="eye-off" label="표시 해제" onPress={() => setResolution(null)} />
          </>
        ) : panel ? (
          <>
            <ResolutionEditor item={panel === 'edit' ? item : undefined} close={close} />
            {panel === 'replace' ? <ResolutionChoices current={item.id} close={close} /> : null}
          </>
        ) : null}
      </Sheet>
    </>
  );
}

function ResolutionEditor({ item, close }: { item?: Insight; close: () => void }) {
  const { colors } = useTheme();
  const draft = useRef(item?.text ?? '');
  const editor = useWritingInput(item?.text ?? '');
  const [canSave, setCanSave] = useState(!!item);
  return (
    <View style={styles.editor}>
      <TextInput {...editor.inputProps} multiline maxLength={MAX_INSIGHT_CHARS} textAlignVertical="top"
        accessibilityLabel="다짐 입력" placeholder="앞으로 지킬 다짐" placeholderTextColor={colors.textFaint}
        onChangeText={text => {
          draft.current = text;
          editor.typedText(text);
          setCanSave(!!text.trim());
        }}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
      <Button label={item ? '저장' : '새 다짐으로 표시'} kind="primary" disabled={!canSave} onPress={() => {
        if (item) updateInsight(item.id, { text: draft.current });
        else createResolution(draft.current);
        close();
      }} />
    </View>
  );
}

function ResolutionChoices({ current, close }: { current: string; close: () => void }) {
  const { colors } = useTheme();
  const all = insights.useValue();
  const choices = sortInsights(all.filter(row => row.kind === 'resolve' && row.id !== current && row.text.trim()));
  if (!choices.length) return null;
  return (
    <>
      <Txt variant="smallStrong" tone="muted" style={styles.label}>이전 다짐에서 선택</Txt>
      {choices.map(row => (
        <Pressable key={row.id} accessibilityRole="button" onPress={() => { setResolution(row.id); close(); }}
          style={({ pressed }) => [styles.choice, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surfaceElevated }]}>
          <Txt numberOfLines={3}>{row.text}</Txt>
        </Pressable>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: CARD_INSET, marginBottom: CARD_GAP, paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, gap: space.xs,
  },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  editor: { gap: space.sm, paddingHorizontal: space.md },
  input: {
    ...(type.body as object), fontFamily, minHeight: 96, maxHeight: 180, padding: space.md, borderRadius: radius.md,
  },
  label: { marginTop: space.lg, marginHorizontal: space.md, marginBottom: space.sm },
  choice: { padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
