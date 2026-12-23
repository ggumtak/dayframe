import { useRef, useState } from 'react';
import { Keyboard, type TextInputInstance, View } from 'react-native';

import { Button, Chip, Divider, Row, Txt } from '@/components/ui';
import type { BucketWish } from '@/features/bucket/bucket';
import { useSubmitShortcut } from '@/features/keyboard';
import { accessGrowth } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';

import { Action, DayPicker, Field, SourcePicker, styles, useSaving } from './controls';
import { type Journal, savePractice } from './journal';
import { NAME_LIMIT, type Practice, UNIT_LIMIT } from './model';

type Props = { owner: string; onDone: (id: string) => void };
export function NewPractice({ owner, wish, onDone }: Props & { wish?: BucketWish }) {
  const [name, setName] = useState(wish?.title.slice(0, NAME_LIMIT) ?? '');
  const [id] = useState(uuid);
  const input = useRef<TextInputInstance>(null);
  const { submit, saving, error } = useSaving();
  function save() {
    if (!name.trim()) return;
    void submit(async () => {
      const now = Date.now();
      await accessGrowth(owner, book => savePractice(book, undefined, {
        id, kind: 'practice', name: name.trim(), createdAt: now, updatedAt: now, ...(wish ? { wishId: wish.id } : {}),
      }));
      Keyboard.dismiss();
      onDone(id);
    });
  }
  useSubmitShortcut(save, { canSubmit: !!name.trim() && !saving });
  return (
    <View style={styles.stack}>
      <Field inputRef={input} label="연습 이름" value={name} onChangeText={setName}
        editable={!saving} maxLength={NAME_LIMIT} onSubmitEditing={save} returnKeyType="done" />
      {wish ? <Txt variant="small" tone="muted">버킷리스트 · {wish.title}</Txt> : (
        <View style={styles.wrap}>
          {['영어', '운동', '직접 입력'].map(title => (
            <Chip key={title} label={title} selected={name === title} onPress={() => {
              if (title === '직접 입력') { input.current?.focus(); return; }
              setName(title);
              Keyboard.dismiss();
            }} />
          ))}
        </View>
      )}
      {error}
      <Button label="연습 만들기" disabled={!name.trim()} loading={saving} onPress={save} />
    </View>
  );
}

export function PracticeEditor({ owner, practice, log, today, wishes, onDone }: Props & {
  practice: Practice; log: Journal; today: string; wishes?: BucketWish[];
}) {
  const [name, setName] = useState(practice.name);
  const [goal, setGoal] = useState(practice.goal ?? '');
  const [unit, setUnit] = useState(practice.unit ?? '');
  const [target, setTarget] = useState(practice.target);
  const [link, setLink] = useState(practice.link);
  const [wishId, setWish] = useState(practice.wishId);
  const [pick, setPick] = useState(false);
  const { submit, saving, error } = useSaving();
  const excluded = new Set([...log.links].filter(([, v]) => v.practice.id !== practice.id).map(([key]) => key));
  const wish = wishes?.find(v => v.id === wishId);
  function save() {
    if (!name.trim()) return;
    void submit(async () => {
      const after = { ...practice, name: name.trim(), goal: goal.trim() || undefined,
        unit: unit.trim() || undefined, wishId, target, link, updatedAt: Date.now() };
      await accessGrowth(owner, book => savePractice(book, practice, after));
      onDone(practice.id);
    });
  }
  useSubmitShortcut(save, { canSubmit: !!name.trim() && !saving });
  return (
    <View style={styles.stack}>
      <Field titled label="연습 이름" maxLength={NAME_LIMIT} value={name} onChangeText={setName} />
      {log.copies.map((v, i) => v.kind === 'practice' && v.id === practice.id ? (
        <Row key={i} label="다른 수정본" detail={[v.name, v.goal, v.unit, v.target].filter(Boolean).join(' · ')}
          detailBelow onPress={() => {
            setName(v.name);
            setGoal(v.goal ?? '');
            setTarget(v.target);
            setUnit(v.unit ?? '');
          }} />
      ) : null)}
      <Field titled label="이루고 싶은 일" multiline value={goal} onChangeText={setGoal} />
      <DayPicker label="목표 날짜" day={target} today={today} onSelect={setTarget} />
      <Field titled label="기록 단위" maxLength={UNIT_LIMIT} value={unit} onChangeText={setUnit} />
      <Divider />
      <SourcePicker link={link} onChange={setLink} excluded={excluded} />
      {wishId ? <Row icon="star" label={wish?.title ?? '연결을 확인할 수 없어요'} detail="연결 해제" detailBelow
        onPress={() => { setWish(undefined); setPick(false); }} /> : null}
      <Action label="버킷리스트에서 연결" open={pick} onPress={() => setPick(!pick)} />
      {pick ? <>
        {wishes?.map(item => <Row key={item.id} label={item.title} radioChecked={item.id === wishId}
          onPress={() => { setWish(item.id); setPick(false); }} />)}
        {!wishes?.length ? <Txt tone="muted">{wishes ? '아직 소망이 없어요.' : '버킷리스트를 확인할 수 없어요.'}</Txt> : null}
      </> : null}
      {error}
      <Button label="저장" disabled={!name.trim()} loading={saving} onPress={save} />
    </View>
  );
}

function usePracticeChange({ owner, practice, onDone }: Props & { practice: Practice }) {
  const { submit, saving, error } = useSaving();
  function change(patch: Partial<Practice>) {
    if (saving) return;
    void submit(async () => {
      const updated = { ...practice, ...patch, updatedAt: Date.now() };
      // A resumed practice starts collecting new events from now, never the paused interval.
      if (practice.state && !updated.state) updated.resumedAt = updated.updatedAt;
      if (updated.state) updated.pinned = false;
      await accessGrowth(owner, book => savePractice(book, practice, updated));
      onDone(practice.id);
    });
  }
  return { change, saving, error };
}

export function ResumePractice(props: Props & { practice: Practice }) {
  const { change, saving, error } = usePracticeChange(props);
  return (
    <>
      <Button label="다시 시작" kind="secondary" loading={saving} onPress={() => change({ state: undefined })} />
      {error}
    </>
  );
}

export function PracticeActions({ edit, ...props }: Props & { practice: Practice; edit: () => void }) {
  const { practice } = props;
  const { change, error } = usePracticeChange(props);
  return (
    <>
      <Row icon="edit-2" label="연습 수정" onPress={edit} />
      {!practice.state ? <Row icon="bookmark" label={practice.pinned ? '고정 해제' : '맨 앞에 고정'}
        onPress={() => change({ pinned: !practice.pinned })} /> : null}
      {practice.state ? <Row icon="play" label="다시 시작" onPress={() => change({ state: undefined })} />
        : <Row icon="pause" label="잠시 쉬기" onPress={() => change({ state: 'paused' })} />}
      {practice.state !== 'archived' ? <Row icon="archive" label="보관하기" onPress={() => change({ state: 'archived' })} /> : null}
      {error}
    </>
  );
}
