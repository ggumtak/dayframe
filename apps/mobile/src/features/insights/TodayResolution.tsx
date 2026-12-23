import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Button, Icon, Row, Sheet, Txt } from '@/components/ui';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { useSubmitShortcut } from '@/features/keyboard';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, fontFamily, radius, space, type, useTheme } from '@/theme';

import { activeResolution, MAX_INSIGHT_CHARS, sortInsights } from './model';
import { type DraftMode, type ResolutionTarget, sameSelection } from './resolutionDraft';
import { clearResolution, insights, replaceTodayResolution, resolutionSelection, saveInsightText, setResolution } from './store';

type Panel = { mode: 'actions' | DraftMode; target: ResolutionTarget };

// Keep the sheet mounted across selection changes, independent of the live card.
export const TodayResolution = memo(function TodayResolution() {
  const list = insights.useValue();
  const selection = resolutionSelection.useValue();
  const item = activeResolution(list, selection);
  const { colors } = useTheme();
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const hide = (target: ResolutionTarget) => {
    const undo = clearResolution(target.selection);
    close();
    if (undo) showToast('하루의 다짐 표시를 해제했어요.', { actionLabel: '실행 취소', onAction: () => { undo(); } });
  };
  if (panel?.mode === 'actions' && !sameSelection(list, selection, panel.target)) close();
  if (!item && !panel) return null;
  return (
    <>
      {item && selection ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`하루의 다짐: ${item.text}`}
          onPress={() => setPanel({ mode: 'actions', target: { item, selection } })}
          style={({ pressed }) => [styles.card, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
          <View style={styles.heading}>
            <Txt variant="caption" tone="muted">하루의 다짐</Txt>
            <Icon name="edit-2" size={14} color={colors.textMuted} />
          </View>
          <Txt variant="taskTitle" numberOfLines={3}>{item.text}</Txt>
        </Pressable>
      ) : null}
      <Sheet visible={panel !== null} onClose={close}
        title={panel?.mode === 'replace' ? '다른 다짐으로 바꾸기' : panel?.mode === 'edit' ? '다짐 수정' : '하루의 다짐'}>
        {panel?.mode === 'actions' ? (
          <>
            <Row icon="edit-2" label="수정" onPress={() => setPanel({ ...panel, mode: 'edit' })} />
            <Row icon="repeat" label="다른 다짐으로 바꾸기" onPress={() => setPanel({ ...panel, mode: 'replace' })} />
            <Row icon="eye-off" label="표시 해제" onPress={() => hide(panel.target)} />
          </>
        ) : panel ? (
          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            <ResolutionEditor mode={panel.mode} target={panel.target} close={close} />
            {panel.mode === 'replace' && sameSelection(list, selection, panel.target)
              ? <ResolutionChoices current={panel.target} close={close} /> : null}
          </ScrollView>
        ) : null}
      </Sheet>
    </>
  );
});

function ResolutionEditor({ mode, target, close }: { mode: DraftMode; target: ResolutionTarget; close: () => void }) {
  const { colors } = useTheme();
  const list = insights.useValue();
  const editing = mode === 'edit';
  const current = editing ? list.find(row => row.id === target.item.id && row.kind === 'resolve') : undefined;
  const selectionChanged = !sameSelection(list, resolutionSelection.useValue(), target);
  const opening = useRef(target.item);
  const draft = useRef(editing ? target.item.text : '');
  const { inputProps, replaceText, typedText } = useWritingInput(editing ? target.item.text : '');
  const [change, setChange] = useState<'clean' | 'empty' | 'dirty'>('clean');

  // Let Android own IME composition. Only replace text while the editor is clean.
  useLayoutEffect(() => {
    if (current && change === 'clean' && current.text !== opening.current.text) {
      opening.current = current;
      draft.current = current.text;
      replaceText(current.text);
    }
  }, [current, change, replaceText]);

  const submit = () => {
    const separate = editing ? saveInsightText(opening.current, draft.current) : replaceTodayResolution(target, draft.current);
    if (separate) {
      showToast('작성한 글을 깨달음에 새 다짐으로 따로 저장했어요.');
    }
    close();
  };
  useSubmitShortcut(submit, { canSubmit: change === 'dirty' });

  return (
    <View style={styles.editor}>
      {editing && !current ? (
        <Txt variant="small" tone="muted">원래 다짐이 사라졌어요. 수정한 글은 새 다짐으로 저장돼요.</Txt>
      ) : selectionChanged ? (
        <Txt variant="small" tone="muted">{editing
          ? '하루의 다짐이 바뀌었어요. 원래 글을 수정해요.'
          : '하루의 다짐이 바뀌었어요. 작성한 글은 깨달음에 따로 저장할 수 있어요.'}</Txt>
      ) : null}
      <TextInput {...inputProps} multiline maxLength={MAX_INSIGHT_CHARS} textAlignVertical="top"
        accessibilityLabel="다짐 입력" placeholder="앞으로 지킬 다짐" placeholderTextColor={colors.textFaint}
        onChangeText={text => {
          draft.current = text;
          typedText(text);
          const unchanged = editing && text.trim() === opening.current.text.trim();
          setChange(unchanged ? 'clean' : text.trim() ? 'dirty' : 'empty');
        }}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
      <Button label={editing ? '저장' : selectionChanged ? '따로 저장' : '새 다짐으로 표시'} kind="primary" disabled={change !== 'dirty'} onPress={submit} />
    </View>
  );
}

function ResolutionChoices({ current, close }: { current: ResolutionTarget; close: () => void }) {
  const { colors } = useTheme();
  const all = insights.useValue();
  const choices = sortInsights(all.filter(row => row.kind === 'resolve' && row.id !== current.item.id && row.text.trim()));
  if (!choices.length) return null;
  return (
    <>
      <Txt variant="smallStrong" tone="muted" style={styles.label}>저장된 다짐에서 선택</Txt>
      {choices.map(row => (
        <Pressable key={row.id} accessibilityRole="button" onPress={() => { setResolution(row.id, current.selection); close(); }}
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
  scroll: { flexGrow: 0, flexShrink: 1 },
  editor: { gap: space.sm, paddingHorizontal: space.md },
  input: {
    ...(type.body as object), fontFamily, minHeight: 96, maxHeight: 180, padding: space.md, borderRadius: radius.md,
  },
  label: { marginTop: space.lg, marginHorizontal: space.md, marginBottom: space.sm },
  choice: { padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
