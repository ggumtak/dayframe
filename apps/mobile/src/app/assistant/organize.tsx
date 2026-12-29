import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Button, Chip, Icon, safeBack, Sheet, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { nextPosition, useProjects, useTaskActions } from '@/data/tasks';
import { type AiResult, runAi } from '@/features/ai/client';
import { AiErrorView, AiLoading, AiScreen, KeyGate, Toggle, UsageLine } from '@/features/ai/components';
import { PRIORITY_LABEL } from '@/features/ai/labels';
import { ORGANIZE_SYSTEM, organizeUser } from '@/features/ai/prompts';
import { savedScope } from '@/features/ai/savedPlace';
import { type OrganizedTask, organizeSchema } from '@/features/ai/schemas';
import { nowContext, parseIsoDate } from '@/features/ai/time';
import { useAiRequest } from '@/features/ai/useAiRequest';
import { useScreenFocused, useSubmitShortcut } from '@/features/keyboard';
import { finishOrganizedDraft, organizedDraftNotes } from '@/features/quick-add/QuickAdd';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { parseTimeInput, timeInputText } from '@/features/tasks/timeInput';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { stillListening, useVoice, useVoiceBusy, voice } from '@/features/voice/useVoice';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, formatDate, formatDurationMinutes, formatTime, instantFor, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { Priority, Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

const DURATION_PRESETS: readonly number[] = [15, 30, 45, 60, 90, 120];

interface Draft extends OrganizedTask {
  key: number;
  include: boolean;
}

function when(draft: Pick<Draft, 'date' | 'minutes'>, now: Temporal.PlainDate, timeFormat: TimeFormat): string | null {
  const date = parseIsoDate(draft.date);
  if (!date) return null;
  return formatDate(date, now) + (draft.minutes !== null ? ' ' + formatTime(draft.minutes, timeFormat) : '');
}

function DraftRow({ draft, now, timeFormat, onToggle, onEdit }: {
  draft: Draft; now: Temporal.PlainDate; timeFormat: TimeFormat; onToggle: () => void; onEdit: () => void;
}) {
  const { colors } = useTheme();
  const date = when(draft, now, timeFormat);
  const meta = [date, draft.list ?? '미분류', draft.durationMinutes ? formatDurationMinutes(draft.durationMinutes) : null].filter(Boolean);
  return (
    <View style={[styles.row, { borderBottomColor: colors.border, opacity: draft.include ? 1 : 0.55 }]}>
      <Toggle on={draft.include} onPress={onToggle} label={`${draft.title} 포함`} />
      <Pressable accessibilityRole="button" accessibilityLabel={`${draft.title} 수정`} onPress={onEdit} style={{ flex: 1, gap: 4 }}>
        <Txt variant="bodyStrong">{draft.title}</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 }}>
          {draft.priority < 4 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <PriorityMark priority={draft.priority} trailingSpace={false} style={type.caption} />
              <Txt variant="caption" tone="muted">{PRIORITY_LABEL[draft.priority]}</Txt>
            </View>
          ) : null}
          <Txt variant="caption" tone="muted">{meta.join(' · ')}</Txt>
        </View>
        {draft.subtasks.map((sub, idx) => (
          <View key={`${sub}-${idx}`} style={styles.sub}>
            <View style={[styles.subDot, { borderColor: colors.textFaint }]} />
            <Txt variant="small" tone="muted" style={{ flex: 1 }}>{sub}</Txt>
          </View>
        ))}
      </Pressable>
      <Icon name="edit-2" size={14} color={colors.textFaint} />
    </View>
  );
}

function EditSheetForm({ draft, lists, now, onClose, onSave }: {
  draft: Draft; lists: string[]; now: Temporal.PlainDate; onClose: () => void; onSave: (draft: Draft) => void;
}) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const [title, setTitle] = useState(draft.title);
  const [date, setDate] = useState<string | null>(draft.date);
  const [time, setTime] = useState(draft.minutes !== null ? timeInputText(draft.minutes) : '');
  const [list, setList] = useState<string | null>(draft.list);
  const [priority, setPriority] = useState<Priority>(draft.priority);
  const [durationMinutes, setDurationMinutes] = useState<number | null>(draft.durationMinutes);

  const minutes = time.trim() ? parseTimeInput(time) : null;
  const timeBad = !!time.trim() && minutes === null;
  const days = [0, 1, 2, 3, 4, 5, 6].map((offset) => now.add({ days: offset }));
  const custom = date && !days.some((day) => day.toString() === date) ? parseIsoDate(date) : null;
  const customDuration = durationMinutes !== null && !DURATION_PRESETS.includes(durationMinutes) ? durationMinutes : null;

  const save = () => {
    if (!title.trim() || timeBad) return;
    onSave({
      ...draft,
      title: title.trim(),
      date: minutes !== null && !date ? now.toString() : date,
      minutes,
      list,
      priority,
      durationMinutes,
    });
    onClose();
  };
  useSubmitShortcut(save, { canSubmit: !!title.trim() && !timeBad });

  return (
    <>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={{ maxHeight: Math.min(520, Math.round(windowHeight * 0.55)) }}
        contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>
        <TextInput
          value={title} onChangeText={setTitle} accessibilityLabel="제목" placeholder="할 일 제목" placeholderTextColor={colors.textFaint}
          style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text, fontFamily }]} />
        <Txt variant="smallStrong" tone="muted">날짜</Txt>
        <View style={styles.chips}>
          <Chip label="날짜 없음" selected={!date} onPress={() => { setDate(null); setTime(''); }} />
          {custom ? <Chip label={formatDate(custom, now)} selected onPress={() => {}} /> : null}
          {days.map((day) => (
            <Chip key={day.toString()} label={formatDate(day, now)} selected={date === day.toString()} onPress={() => setDate(day.toString())} />
          ))}
        </View>
        <Txt variant="smallStrong" tone="muted">시간</Txt>
        <TextInput
          value={time} onChangeText={setTime} accessibilityLabel="시간" placeholder="예: 19:00, 오후 7시 (비워 두면 시간 없음)"
          placeholderTextColor={colors.textFaint} keyboardType="numbers-and-punctuation"
          style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text, fontFamily, borderColor: timeBad ? colors.danger : 'transparent' }]} />
        {timeBad ? <Txt variant="small" tone="danger">시간 형식이 올바르지 않아요. 19:00처럼 입력해 주세요.</Txt> : null}
        <Txt variant="smallStrong" tone="muted">우선순위</Txt>
        <PriorityPicker
          value={priority}
          onChange={(next) => {
            haptic.tap();
            setPriority(next);
          }} />
        <Txt variant="smallStrong" tone="muted">소요 시간</Txt>
        <View style={styles.chips}>
          <Chip label="없음" selected={durationMinutes === null} onPress={() => setDurationMinutes(null)} />
          {customDuration !== null ? (
            <Chip label={formatDurationMinutes(customDuration)} selected onPress={() => {}} />
          ) : null}
          {DURATION_PRESETS.map((preset) => (
            <Chip
              key={preset}
              label={formatDurationMinutes(preset)}
              selected={durationMinutes === preset}
              onPress={() => setDurationMinutes(preset)} />
          ))}
        </View>
        <Txt variant="smallStrong" tone="muted">목록</Txt>
        <View style={styles.chips}>
          <Chip label="미분류" selected={!list} onPress={() => setList(null)} />
          {lists.map((name) => <Chip key={name} label={name} selected={list === name} onPress={() => setList(name)} />)}
        </View>
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
        <Button label="취소" kind="secondary" onPress={onClose} style={{ flex: 1 }} />
        <Button label="저장" onPress={save} disabled={!title.trim() || timeBad} style={{ flex: 2 }} />
      </View>
    </>
  );
}

function EditSheet({ draft, lists, now, onClose, onSave }: {
  draft: Draft | null; lists: string[]; now: Temporal.PlainDate; onClose: () => void; onSave: (draft: Draft) => void;
}) {
  return (
    <Sheet visible={!!draft} onClose={onClose} title="할 일 수정">
      {draft ? <EditSheetForm key={draft.key} draft={draft} lists={lists} now={now} onClose={onClose} onSave={onSave} /> : null}
    </Sheet>
  );
}

const ORGANIZE_CHANNEL = 'organize';

function toDrafts(tasks: OrganizedTask[]): Draft[] {
  return tasks.map((task, index) => ({ ...task, key: index, include: true }));
}

let lastOrganizeMemo = '';
let cachedOrganizeDrafts: { result: AiResult<OrganizedTask[]>; drafts: Draft[] } | null = null;

registerAccountStoreReset(() => {
  lastOrganizeMemo = '';
  cachedOrganizeDrafts = null;
});

/** 메모 정리: free text in, a preview of tasks out; nothing is created until "N개 추가". */
export default function Organize() {
  const { colors } = useTheme();
  const zone = deviceTimeZone();
  const { timeFormat, dayStartHour } = usePersonalPrefs();
  const todayIso = useLogicalTodayKey(dayStartHour, zone);
  const now = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);
  const { data: projects } = useProjects();
  const taskActions = useTaskActions();
  const request = useAiRequest<OrganizedTask[]>(ORGANIZE_CHANNEL);
  // Quick add's "AI로 정리" brings along whatever was typed there.
  const { text: carried, draftId } = useLocalSearchParams<{ text?: string; draftId?: string }>();
  const [sourceNotes] = useState(() => organizedDraftNotes(draftId));
  const carriedText = typeof carried === 'string' ? carried : '';
  const [memo, setMemo] = useState(() => carriedText || (request.state.status !== 'idle' ? lastOrganizeMemo : ''));
  const [draftEdits, setDraftEdits] = useState<{ result: AiResult<OrganizedTask[]>; drafts: Draft[] } | null>(() => {
    if (request.state.status !== 'done') return null;
    if (cachedOrganizeDrafts && cachedOrganizeDrafts.result === request.state.result) return cachedOrganizeDrafts;
    return null;
  });
  const [editing, setEditing] = useState<Draft | null>(null);
  const memoBox = useRef<TextInputInstance>(null);
  const speech = useVoice(memoBox, { active: useScreenFocused(), unsent: () => memo });
  const speaking = useVoiceBusy(speech);

  const appliedCarriedRef = useRef(false);
  useEffect(() => {
    if (!carriedText || appliedCarriedRef.current) return;
    appliedCarriedRef.current = true;
    if (request.state.status === 'done' || request.state.status === 'error') {
      cachedOrganizeDrafts = null;
      request.reset();
    }
    // Reset any stale finished/error result once on mount when launched from quick add with new text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carriedText]);

  const { state } = request;
  const baseDrafts = useMemo(() => {
    if (state.status !== 'done') return null;
    if (cachedOrganizeDrafts && cachedOrganizeDrafts.result === state.result) return cachedOrganizeDrafts.drafts;
    return toDrafts(state.result.data);
  }, [state]);

  const drafts: Draft[] | null = state.status === 'done'
    ? (draftEdits && draftEdits.result === state.result ? draftEdits.drafts : baseDrafts)
    : null;

  const updateDrafts = (updater: (prev: Draft[] | null) => Draft[] | null) => {
    if (state.status !== 'done') return;
    const current = draftEdits && draftEdits.result === state.result ? draftEdits.drafts : baseDrafts;
    const next = updater(current);
    if (next) {
      const entry = { result: state.result, drafts: next };
      cachedOrganizeDrafts = entry;
      setDraftEdits(entry);
    } else {
      cachedOrganizeDrafts = null;
      setDraftEdits(null);
    }
  };

  const listNames = useMemo(() => (projects ?? []).slice().sort((a, b) => a.position - b.position).map((project) => project.name), [projects]);
  const chosen = useMemo(() => drafts?.filter((draft) => draft.include) ?? [], [drafts]);

  const organize = async () => {
    const text = memo.trim() || lastOrganizeMemo.trim();
    if (!text || stillListening()) return;
    voice?.drop(speech);
    lastOrganizeMemo = text;
    cachedOrganizeDrafts = null;
    setDraftEdits(null);
    const instant = Temporal.Now.instant();
    const currentToday = logicalToday(zone, dayStartHour, instant);
    await request.run((signal) => runAi({
      feature: 'organize', system: ORGANIZE_SYSTEM,
      user: organizeUser(text, nowContext(instant, zone, dayStartHour), listNames),
      schema: organizeSchema(listNames, currentToday), effort: 'low', signal,
    }));
  };

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text.trim()) setMemo((current) => (current.trim() ? current.trimEnd() + '\n' + text : text));
      else showToast('복사된 내용이 없어요.', { why: 'blocked' });
    } catch {
      showToast('내용을 붙여넣지 못했어요.', { tone: 'error' });
    }
  };

  const add = () => {
    if (!chosen.length) return;
    const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const byName = new Map((projects ?? []).map((project) => [project.name, project.id]));
    const placed = new Map<string, number>();
    const createdIds: string[] = [];
    const lists: (string | null)[] = [];
    for (const draft of chosen) {
      const projectId = draft.list ? byName.get(draft.list) ?? null : null;
      lists.push(projectId);
      const slot = projectId ?? '';
      const base = placed.get(slot)
        ?? nextPosition(openTasks.filter((task) => !task.parent_task_id && (task.project_id ?? '') === slot));
      placed.set(slot, base + 1024);
      const date = parseIsoDate(draft.date);
      const parentId = taskActions.create({
        input: {
          title: draft.title, priority: draft.priority, timezone: zone, position: base,
          ...(projectId ? { project_id: projectId } : {}),
          ...(date ? { due_at: instantFor(date, draft.minutes, zone), all_day: draft.minutes === null } : {}),
          ...(draft.durationMinutes ? { duration_minutes: draft.durationMinutes } : {}),
        },
      });
      createdIds.push(parentId);
      draft.subtasks.forEach((title, index) => {
        taskActions.create({ input: { title, priority: 4, timezone: zone, position: (index + 1) * 1024, parent_task_id: parentId } });
      });
    }
    haptic.success();
    showToast(`할 일 ${chosen.length}개를 추가했어요.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        createdIds.forEach((id) => taskActions.remove(id));
      },
    });
    finishOrganizedDraft(draftId, !!sourceNotes && memo.includes(sourceNotes));
    lastOrganizeMemo = '';
    cachedOrganizeDrafts = null;
    setDraftEdits(null);
    request.reset();
    // From quick add, back to where that was opened; otherwise to the list that shows what was made.
    if (carriedText) safeBack();
    else router.dismissTo({ pathname: '/inbox', params: { scope: savedScope(lists), at: String(Date.now()) } });
  };

  const preview = state.status === 'done' && drafts;
  useSubmitShortcut(organize, {
    canSubmit: !!memo.trim() && !speaking,
    enabled: state.status !== 'loading' && state.status !== 'error' && !preview,
  });

  const footer = state.status === 'loading' || state.status === 'error' ? undefined : preview ? (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      <Button
        label="다시 쓰기"
        kind="secondary"
        onPress={() => {
          cachedOrganizeDrafts = null;
          setDraftEdits(null);
          request.reset();
        }}
        style={{ flex: 1 }} />
      <Button label={chosen.length ? `${chosen.length}개 추가` : '선택한 할 일 없음'} icon="plus" disabled={!chosen.length} onPress={add} style={{ flex: 2 }} />
    </View>
  ) : (
    <View style={{ gap: space.sm }}>
      <VoiceStrip target={speech} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <VoiceButton target={speech} />
        <Button label="정리" leading={<AiIcon size={16} color={colors.onAccent} />} disabled={!memo.trim() || speaking}
          onPress={() => void organize()} style={{ flex: 1 }} />
      </View>
    </View>
  );

  return (
    <AiScreen title="메모 정리" footer={footer}>
      <KeyGate>
        {state.status === 'loading' ? (
          <AiLoading message="메모를 할 일로 정리하고 있어요." onCancel={request.cancel} />
        ) : state.status === 'error' ? (
          <AiErrorView
            kind={state.kind}
            detail={state.detail}
            onRetry={() => void organize()}
            secondaryAction={{ label: '메모 수정', icon: 'edit-2', onPress: () => request.reset() }}
          />
        ) : preview ? (
          <>
            {!drafts.length ? (
              <Txt variant="small" tone="muted">메모에서 할 일을 찾지 못했어요.</Txt>
            ) : null}
            {drafts.map((draft) => (
              <DraftRow
                key={draft.key} draft={draft} now={now} timeFormat={timeFormat} onEdit={() => setEditing(draft)}
                onToggle={() => updateDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, include: !item.include } : item)) ?? null)} />
            ))}
            <UsageLine result={state.result} />
          </>
        ) : (
          <>
            {sourceNotes && !memo.includes(sourceNotes) ? (
              <Chip icon="plus" label="빠른 추가 메모도 포함" onPress={() => setMemo((current) => [current.trim(), sourceNotes].filter(Boolean).join('\n'))} />
            ) : null}
            <View style={[styles.memo, { backgroundColor: colors.surfaceMuted }]}>
              <TextInput
                ref={memoBox} value={memo} multiline
                onChangeText={(text) => { if (!voice?.typed(speech, text)) setMemo(text); }} textAlignVertical="top" accessibilityLabel="메모"
                placeholder="예: 내일 10시 치과, 금요일까지 보고서, 주말 장보기"
                placeholderTextColor={colors.textFaint} style={[styles.memoInput, { color: colors.text, fontFamily }]} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Pressable accessibilityRole="button" accessibilityLabel="붙여넣기" onPress={() => void paste()} hitSlop={6} style={styles.paste}>
                <Icon name="clipboard" size={16} color={colors.accentText} />
                <Txt variant="smallStrong" tone="accent">붙여넣기</Txt>
              </Pressable>
              {memo ? (
                <Pressable accessibilityRole="button" accessibilityLabel="지우기" onPress={() => { voice?.drop(speech); setMemo(''); }} hitSlop={6} style={styles.paste}>
                  <Txt variant="smallStrong" tone="muted">지우기</Txt>
                </Pressable>
              ) : null}
            </View>
          </>
        )}
      </KeyGate>
      <EditSheet
        draft={editing} lists={listNames} now={now} onClose={() => setEditing(null)}
        onSave={(next) => updateDrafts((list) => list?.map((item) => (item.key === next.key ? next : item)) ?? null)} />
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  sub: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 2 },
  subDot: { width: 10, height: 10, borderRadius: 3, borderWidth: 1.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 46, fontSize: 16, borderWidth: 1, borderColor: 'transparent' },
  memo: { borderRadius: radius.lg, padding: space.md, minHeight: 260 },
  memoInput: { flex: 1, fontSize: 16, lineHeight: 24, minHeight: 236 },
  paste: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40 },
});
