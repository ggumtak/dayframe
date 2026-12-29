import { type Href, router } from 'expo-router';
import { memo, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Button, Icon, Loading, Row, Sheet, Txt } from '@/components/ui';
import { loadEditDrafts, useEditDraft } from '@/features/diary/editDrafts';
import { EDIT_RESUMED, NEW_RESOLUTION, NEW_RESUMED } from '@/features/diary/editDraftsModel';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { useSubmitShortcut } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, fontFamily, radius, space, type, useTheme } from '@/theme';

import { dayLines } from '../../../../../packages/shared/resolutionLines';

import * as copy from './copy';
import { dailyResolution, dayBefore, eveningDone } from './daily';
import { DraftsUnread } from './DraftsUnread';
import { activeResolution, type Insight, type ResolutionSelection, sortInsights } from './model';
import { type DraftMode, type ResolutionTarget, sameSelection } from './resolutionDraft';
import { saying } from './saying';
import { clearResolution, insights, replaceTodayResolution, resolutionLines, resolutionSelection, saveInsightText, setResolution } from './store';
import { Suggestion } from './Suggestion';
import { overLength, TooLong } from './TooLong';
import { chosenOn, useEvening } from './useDaily';
import { Settled, useSaving } from './useSaving';
import { noteKey } from './writingDraftsModel';

const PICK_TITLE = '하루의 다짐 정하기', CHANGE_TITLE = '다른 다짐으로 바꾸기';

type Panel = { mode: 'actions' | DraftMode; target: ResolutionTarget };

// Keep the sheet mounted across selection changes, independent of the live card.
export const TodayResolution = memo(function TodayResolution() {
  const list = insights.useValue();
  const selection = resolutionSelection.useValue();
  const item = activeResolution(list, selection);
  useEffect(loadEditDrafts, []);
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const hide = (target: ResolutionTarget) => {
    const undo = target.selection && clearResolution(target.selection);
    close();
    if (undo) showToast('하루의 다짐 표시를 해제했어요.', { actionLabel: '실행 취소', onAction: () => { undo(); } });
  };
  const go = (href: Href) => { close(); router.push(href); };
  if (panel?.mode === 'actions' && !sameSelection(list, selection, panel.target)) close();
  if (!item && !panel) return null;
  return (
    <>
      {item && selection ? <ActiveCard item={item} selection={selection} onPress={() => setPanel({ mode: 'actions', target: { item, selection } })} /> : null}
      <Sheet visible={panel !== null} onClose={close}
        title={panel?.mode === 'replace' ? CHANGE_TITLE : panel?.mode === 'edit' ? '다짐 수정' : '하루의 다짐'}>
        {panel?.mode === 'actions' ? (
          <>
            <EveningRow onPress={() => go('/resolution/evening')} />
            <Row icon="sun" label={copy.openSunday} onPress={() => go('/resolution/sunday')} />
            <Row icon="edit-2" label="수정" onPress={() => setPanel({ ...panel, mode: 'edit' })} />
            <Row icon="repeat" label={CHANGE_TITLE} onPress={() => setPanel({ ...panel, mode: 'replace' })} />
            <Row icon="eye-off" label="표시 해제" onPress={() => hide(panel.target)} />
          </>
        ) : panel ? (
          <ResolutionPanel mode={panel.mode} target={panel.target} close={close} />
        ) : null}
      </Sheet>
    </>
  );
});

/** Apart from the rest, so that the evenings written are read only while a 다짐 stands on 할 일. */
function ActiveCard({ item, selection, onPress }: { item: Insight; selection: ResolutionSelection; onPress: () => void }) {
  const { colors } = useTheme();
  const { dayStartHour } = usePersonalPrefs();
  const today = useLogicalTodayKey(dayStartHour);
  const day = dayBefore(today), written = resolutionLines.useValue()[day];
  const yesterday = dailyResolution(today)?.yesterday;
  // The very line that is shown: another one of that day may be waiting unsaved.
  const line = dayLines(written).find(row => row.resolutionId === item.id)?.id;
  return (
    <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`하루의 다짐: ${item.text}`} onPress={onPress}
        style={({ pressed }) => [styles.saying, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <View style={styles.heading}>
          <Txt variant="small" tone="muted">하루의 다짐</Txt>
          <Icon name="edit-2" size={14} color={colors.textMuted} />
        </View>
        <Txt variant="taskTitle" numberOfLines={3} style={saying}>{item.text}</Txt>
      </Pressable>
      {yesterday ? (
        <CardLine label={`${copy.yesterday}: ${yesterday}`} onPress={() => router.push({ pathname: '/resolution/evening', params: { day, line } })}>
          <Txt variant="small" tone="faint">{copy.yesterday}</Txt>
          <Txt variant="small" tone="muted" numberOfLines={2} style={styles.fill}>{yesterday}</Txt>
        </CardLine>
      ) : null}
      <NextStep today={today} chosen={chosenOn(selection, today, dayStartHour)} dayStartHour={dayStartHour} />
    </View>
  );
}

function EveningRow({ onPress }: { onPress: () => void }) {
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  resolutionLines.useValue();
  return <Row icon="edit-3" label={eveningDone(today) ? copy.editEvening : copy.openEvening} onPress={onPress} />;
}

function CardLine({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { haptic.tap(); onPress(); }}
      style={({ pressed }) => [styles.line, { borderTopColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      {children}
    </Pressable>
  );
}

/** On Sunday 이번 주의 말 until it is done, and in the evening 오늘의 한 줄 until it is written. Otherwise nothing. */
function NextStep({ today, chosen, dayStartHour }: { today: string; chosen: boolean; dayStartHour: number }) {
  const { colors } = useTheme();
  const evening = useEvening(dayStartHour);
  const sunday = !chosen && Temporal.PlainDate.from(today).dayOfWeek === 7;
  if (!sunday && (!evening || eveningDone(today))) return null;
  const label = sunday ? copy.openSunday : copy.openEvening;
  return (
    <CardLine label={label} onPress={() => router.push(sunday ? '/resolution/sunday' : '/resolution/evening')}>
      <Txt variant="smallStrong" style={[styles.fill, { color: colors.accentText }]}>{label}</Txt>
      <Icon name="chevron-right" size={16} color={colors.textMuted} />
    </CardLine>
  );
}

/** The 할 일 ⋯ menu's row. Shown only while no 다짐 is active, once the stored ones are read. */
export function ResolutionRow({ onPress }: { onPress: () => void }) {
  const list = insights.useValue();
  const selection = resolutionSelection.useValue();
  const ready = [insights.useHydrated(), resolutionSelection.useHydrated()].every(Boolean);
  if (!ready || activeResolution(list, selection)) return null;
  return <Row icon="sun" label={PICK_TITLE} onPress={onPress} />;
}

/** Writes or picks the 하루의 다짐 in the same sheet the card uses to replace one. `current`: the one to replace. */
export function ResolutionPicker({ current, onExited }: { current?: ResolutionTarget; onExited: () => void }) {
  const [target] = useState<ResolutionTarget>(() => current ?? { selection: resolutionSelection.get() });
  const [visible, setVisible] = useState(true);
  const close = () => setVisible(false);
  return (
    <Sheet visible={visible} onClose={close} onExited={onExited} title={current ? CHANGE_TITLE : PICK_TITLE}>
      <ResolutionPanel mode="replace" target={target} close={close} />
    </Sheet>
  );
}

function ResolutionPanel({ mode, target, close }: { mode: DraftMode; target: ResolutionTarget; close: () => void }) {
  const list = insights.useValue();
  const same = sameSelection(list, resolutionSelection.useValue(), target);
  const suggest = !target.item && !list.some(item => item.kind === 'resolve' && item.text.trim() === copy.suggestion);
  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
      <Settled key={targetOf(mode, target)} target={targetOf(mode, target)} wait={<Loading />}><ResolutionEditor mode={mode} target={target} close={close} /></Settled>
      {suggest && same ? <View style={styles.suggestion}><Suggestion target={target} onChosen={close} /></View> : null}
      {mode === 'replace' && same ? <ResolutionChoices current={target} close={close} /> : null}
    </ScrollView>
  );
}

const targetOf = (mode: DraftMode, { item }: ResolutionTarget) => mode === 'edit' && item ? noteKey(item.id) : NEW_RESOLUTION;

function ResolutionEditor({ mode, target, close }: { mode: DraftMode; target: ResolutionTarget; close: () => void }) {
  const { colors } = useTheme();
  const list = insights.useValue();
  const original = mode === 'edit' ? target.item : undefined;
  const editing = !!original;
  const current = original ? list.find(row => row.id === original.id && row.kind === 'resolve') : undefined;
  const selectionChanged = !sameSelection(list, resolutionSelection.useValue(), target);
  const opening = useRef(original);
  const { inputProps, replaceText, typedText } = useWritingInput(original?.text ?? '');
  const [change, setChange] = useState<'clean' | 'empty' | 'dirty'>('clean');
  const [long, setLong] = useState(0);
  const { saving, run, shown } = useSaving(targetOf(mode, target));
  const canSave = change === 'dirty' && !long && !saving;
  // The same draft as in the 깨달음 list: leaving without 저장 keeps it. A new text waits here for the next time too.
  const { open: openEdit, typed: typedEdit, submit: submitEdit, finish: finishEdit, ready, resumed } = useEditDraft((text) => {
    replaceText(text);
    setChange(text.trim() === (opening.current?.text ?? '').trim() ? 'clean' : 'dirty');
    setLong(overLength(text));
  });
  useLayoutEffect(() => { if (!original) openEdit(NEW_RESOLUTION, ''); }, [original, openEdit]);

  // Let Android own IME composition. Only replace text while the editor is clean.
  const started = useRef(false);
  useLayoutEffect(() => {
    if (!original || change !== 'clean') return;
    const saved = current ?? (started.current ? undefined : original);
    if (!saved || (started.current && saved.text === opening.current?.text)) return;
    started.current = true;
    opening.current = saved;
    openEdit(`insight:${saved.id}`, saved.text);
  }, [original, current, change, openEdit]);

  const submit = async () => {
    if (!canSave) return;
    const opened = opening.current, edit = submitEdit();
    if (!edit) return;
    let separate = false;
    if (!await run(async () => {
      separate = opened ? await saveInsightText({ ...opened, text: edit.from }, edit.text) : await replaceTodayResolution(target, edit.text);
      finishEdit(edit);
    })) return;
    if (separate) {
      showToast('작성한 글을 깨달음에 새 다짐으로 따로 저장했어요.', { why: 'unseen' });
    }
    if (shown.current) close();
  };
  useSubmitShortcut(() => void submit(), { canSubmit: canSave });

  return (
    <View style={styles.editor}>
      {editing && !current ? (
        <Txt variant="small" tone="muted">원래 다짐이 사라졌어요. 수정한 글은 새 다짐으로 저장돼요.</Txt>
      ) : selectionChanged ? (
        <Txt variant="small" tone="muted">{editing
          ? '하루의 다짐이 바뀌었어요. 원래 글을 수정해요.'
          : '하루의 다짐이 바뀌었어요. 작성한 글은 깨달음에 따로 저장할 수 있어요.'}</Txt>
      ) : null}
      <TextInput {...inputProps} multiline editable={ready && !saving} textAlignVertical="top"
        accessibilityLabel="다짐 입력" placeholder="앞으로 지킬 다짐" placeholderTextColor={colors.textFaint}
        onChangeText={text => {
          typedEdit(text);
          typedText(text);
          const unchanged = text.trim() === (opening.current?.text ?? '').trim();
          setChange(unchanged ? 'clean' : text.trim() ? 'dirty' : 'empty');
          setLong(overLength(text));
        }}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
      <TooLong length={long} />
      <DraftsUnread />
      {resumed ? <Txt variant="small" tone="muted">{editing ? EDIT_RESUMED : NEW_RESUMED}</Txt> : null}
      <View style={styles.actions}>
        <Button label="취소" kind="secondary" onPress={() => { finishEdit(); close(); }} />
        <Button label={editing ? '저장' : selectionChanged ? '따로 저장' : '새 다짐으로 표시'} kind="primary"
          disabled={!canSave} onPress={() => void submit()} style={{ flexGrow: 1 }} />
      </View>
    </View>
  );
}

function ResolutionChoices({ current, close }: { current: ResolutionTarget; close: () => void }) {
  const { colors } = useTheme();
  const all = insights.useValue();
  const choices = sortInsights(all.filter(row => row.kind === 'resolve' && row.id !== current.item?.id && row.text.trim()));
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
    marginHorizontal: CARD_INSET, marginBottom: CARD_GAP, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden',
  },
  saying: { paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.xs },
  line: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: space.md, paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  fill: { flex: 1 },
  suggestion: { paddingHorizontal: space.md, paddingTop: space.lg },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  editor: { gap: space.sm, paddingHorizontal: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    ...(type.body as object), fontFamily, minHeight: 96, maxHeight: 180, padding: space.md, borderRadius: radius.md,
  },
  label: { marginTop: space.lg, marginHorizontal: space.md, marginBottom: space.sm },
  choice: { padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
