import { router } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Divider, Row, Txt } from '@/components/ui';
import { claimedAccountId, flushPersistedClient, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { FOCUS_LIMITS } from '@/features/focus/model';
import { useFocusStatus } from '@/features/focus/runtime';
import { useSubmitShortcut } from '@/features/keyboard';
import { accessGrowth } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import type { Habit, Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { Action, DayPicker, Field, styles, useSaving } from './controls';
import { dayLabel, duration } from './journal';
import { type Entry, type Practice, UNIT_LIMIT, validMeasure } from './model';
import { Changed, update } from './state';

type Props = { owner: string; practice: Practice; today: string; close: () => void };

export function PracticeTimer({ owner, practice, today, close, next, manual }: Props & { next?: string; manual: () => void }) {
  const focus = useFocusStatus();
  const latest = useRef(focus);
  useLayoutEffect(() => { latest.current = focus; }, [focus]);
  const [choice, choose] = useState(15);
  const [custom, set] = useState('');
  const minutes = choice || Number(custom);
  const { submit, saving, error } = useSaving();
  const active = !!focus.running || focus.onBreak;
  const start = () => submit(async () => {
    if (!active) {
      const id = uuid();
      const now = Date.now();
      const link = practice.link;
      const draft: Entry = { id: 'f:' + id, kind: 'entry', day: today, practiceId: practice.id, focusId: id,
        pending: true, createdAt: now, updatedAt: now };
      await accessGrowth(owner, book => update(book, undefined, draft));
      if (claimedAccountId() !== owner) throw new Changed();
      if (latest.current.running || latest.current.onBreak) {
        await accessGrowth(owner, book => update(book, draft, undefined));
        throw new Changed();
      }
      // A deleted task or an unavailable habit must never break an independent timer.
      const available = link && (link.kind === 'task'
        ? queryClient.getQueryData<Task[]>(keys.tasks)?.some(v => v.id === link.id && !v.completed_at)
        : queryClient.getQueryData<Habit[]>(keys.habits)?.some(v => v.id === link.id && !v.archived_at));
      const target = link && available ? { kind: link.kind, id: link.id } : null;
      latest.current.setTarget(target);
      latest.current.start({ sessionId: id, mode: 'timer', minutes, target });
      if (!await flushPersistedClient()) throw new Error('Focus storage unavailable');
    }
    if (claimedAccountId() !== owner) return;
    close();
    router.navigate('/focus');
  });
  return (
    <View style={styles.stack}>
      <Txt variant="heading">{practice.name}</Txt>
      {next ? <Txt>{next}</Txt> : null}
      {!active ? <>
        <View style={styles.wrap}>
          {[5, 15, 25, 0].map(n => <Chip key={n} label={n ? n + '분' : '직접 입력'} selected={choice === n} onPress={() => choose(n)} />)}
        </View>
        {!choice ? <Field label="집중할 시간(분)" value={custom} onChangeText={set} maxLength={3} keyboardType="number-pad" /> : null}
      </> : null}
      {error}
      <Button icon="play" label={active ? '집중으로 이동' : '집중 시작'} onPress={start} loading={saving}
        disabled={!active && (!Number.isInteger(minutes) || minutes < 1 || minutes > FOCUS_LIMITS.focus.max)} />
      <Action label="시간 없이 기록하기" onPress={manual} />
    </View>
  );
}

export function SessionEditor({ owner, practice, today, close, initial, copies }: Props & {
  initial?: Entry; copies: Entry[];
}) {
  const [id] = useState(uuid);
  const [day, setDay] = useState(initial?.day ?? today);
  const [did, setDid] = useState(initial?.did ?? '');
  const [next, setNext] = useState(initial?.next ?? '');
  const [value, setValue] = useState(initial?.value ?? '');
  const [unit, setUnit] = useState(initial?.unit ?? practice.unit ?? '');
  const [mins, setMins] = useState(initial?.seconds && !initial.focusId ? String(initial.seconds / 60) : '');
  const [more, expand] = useState(!!(initial?.value || initial?.seconds || initial?.next));
  const [deleting, confirm] = useState(false);
  const { submit, saving, error } = useSaving();
  const invalidMinutes = !!mins && (!/^\d+$/.test(mins) || +mins < 1 || +mins > 1440);
  const invalidValue = !!value && (!validMeasure(value) || !unit.trim());
  const seconds = initial?.focusId ? initial.seconds : mins ? +mins * 60 : undefined;
  const valid = !invalidMinutes && !invalidValue && !!(did.trim() || seconds || value || (initial?.habitId && !initial.withdrawn));

  function save() {
    if (!valid) return;
    void submit(async () => {
      const now = Date.now();
      const entry: Entry = { ...initial, id: initial?.id ?? id, kind: 'entry', practiceId: practice.id,
        day, did: did.trim() || undefined, next: next.trim() || undefined, seconds,
        value: value || undefined, unit: value ? unit.trim() : undefined,
        createdAt: initial?.createdAt ?? now, updatedAt: now };
      const after: Entry = JSON.parse(JSON.stringify(entry));
      await accessGrowth(owner, book => update(book, initial, after));
      close();
      showToast('연습 기록을 저장했어요.', { actionLabel: '실행 취소', onAction: () => {
        void accessGrowth(owner, book => update(book, after, initial)).catch(() => showToast('기록이 바뀌어 되돌리지 못했어요.', { tone: 'error' }));
      } });
    });
  }
  useSubmitShortcut(save, { canSubmit: valid && !saving });

  return (
    <View style={styles.stack}>
      {initial ? <Txt tone="muted" variant="small">{dayLabel(day, true)}
        {initial.focusId && seconds ? ' · 집중 ' + duration(seconds) : initial.habitId && !initial.withdrawn ? ' · 습관' : ''}</Txt> : null}
      <Field titled={!!initial} label="오늘 한 일" multiline value={did} onChangeText={setDid} autoFocus={!initial} editable={!saving} />
      {!more ? <Action label="더 남기기" onPress={() => expand(true)} open={false} /> : <>
        <Field titled label="다음에 이어서" value={next} onChangeText={setNext} multiline />
        {!initial?.focusId ? <Field titled label="연습 시간(분)" maxLength={4} value={mins} onChangeText={setMins} keyboardType="number-pad" /> : null}
        {invalidMinutes ? <Txt tone="muted">1~1440분 사이로 적어 주세요.</Txt> : null}
        <View style={styles.row}>
          <Field titled label="기록 값" style={styles.flex} value={value} onChangeText={setValue} maxLength={20} keyboardType="decimal-pad" />
          <Field titled label="단위" style={styles.flex} value={unit} onChangeText={setUnit} maxLength={UNIT_LIMIT} />
        </View>
        {invalidValue ? <Txt tone="muted">숫자와 단위를 확인해 주세요.</Txt> : null}
        {!initial ? <DayPicker label="연습한 날" day={day} today={today} past onSelect={v => setDay(v ?? today)} /> : null}
      </>}
      {copies.map((copy, index) => (
        <Row key={index} label="다른 기기 기록" detail={[copy.did, copy.next, copy.value, copy.unit, copy.seconds && duration(copy.seconds)].filter(Boolean).join(' · ')}
          detailBelow onPress={() => { setDid(copy.did ?? ''); setNext(copy.next ?? ''); setValue(copy.value ?? ''); setUnit(copy.unit ?? '');
            if (!copy.focusId) setMins(copy.seconds ? String(copy.seconds / 60) : '');
            expand(true); }} />
      ))}
      {error}
      <Button label="저장" disabled={!valid} loading={saving} onPress={save} />
      {initial ? <>
        <Divider />
        <Row icon="trash-2" label="연습 기록 삭제" tone="danger" onPress={() => confirm(true)} />
        <ConfirmSheet visible={deleting} title="연습 기록을 삭제할까요?" onClose={() => confirm(false)}
          onConfirm={() => { void submit(async () => {
            await accessGrowth(owner, book => update(book, initial, undefined));
            close();
          }); }} />
      </> : null}
    </View>
  );
}
