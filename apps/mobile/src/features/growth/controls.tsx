import { type RefObject, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, type TextInputInstance, type TextInputProps, View } from 'react-native';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Icon, Row, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { useTasks } from '@/data/tasks';
import { bucketFor, type BucketWish } from '@/features/bucket/bucket';
import { Temporal } from '@/lib/dates';
import { radius, space, type, useTheme } from '@/theme';

import { dayLabel } from './journal';
import { type Link, TEXT_LIMIT } from './model';
import { Changed } from './state';

export const styles = StyleSheet.create({
  stack: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  field: { borderRadius: radius.md, borderWidth: 1, minHeight: 50, paddingHorizontal: space.md, paddingVertical: space.md },
  center: { textAlign: 'center' },
  action: { maxWidth: '100%', minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: space.xs },
  section: { paddingVertical: space.xs, gap: space.sm },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center', justifyContent: 'space-between' },
});

export function Field({ label, inputRef, titled, ...props }: TextInputProps & { label: string; titled?: boolean; inputRef?: RefObject<TextInputInstance | null> }) {
  const { colors } = useTheme();
  const [focused, set] = useState(false);
  const input = (
    <TextInput ref={inputRef} accessibilityLabel={label} maxLength={TEXT_LIMIT} placeholder={titled ? undefined : label} placeholderTextColor={colors.textFaint}
      onFocus={() => set(true)} onBlur={() => set(false)} selectionColor={colors.accent}
      {...props} style={[type.body, styles.field, {
        backgroundColor: colors.surface, borderColor: focused ? colors.accent : colors.border, color: colors.text,
      }, props.multiline && { minHeight: 80, textAlignVertical: 'top' }, !titled && props.style]} />
  );
  return titled ? (
    <View style={[{ gap: space.xs }, props.style]}>
      <Txt variant="smallStrong" tone="muted">{label}</Txt>
      {input}
    </View>
  ) : input;
}

export function Action({ label, onPress, open }: { label: string; onPress: () => void; open?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={open !== undefined ? { expanded: open } : undefined}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
      <View style={styles.row}>
        <Txt variant="bodyStrong" tone="accent" style={{ flexShrink: 1 }}>{label}</Txt>
        {open !== undefined ? <Icon name={open ? 'chevron-up' : 'chevron-down'} size={15} /> : null}
      </View>
    </Pressable>
  );
}

export function useSaving(changed = '기록이 바뀌었어요. 다시 열어 주세요.') {
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(run: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try { await run(); } catch (reason) {
      setError(reason instanceof Changed ? changed
        : '저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return { saving, submit, error: error ? <Txt accessibilityRole="alert" tone="muted">{error}</Txt> : null };
}

export function useWishes(owner: string) {
  const [wishes, set] = useState<BucketWish[]>();
  const [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    const store = bucketFor(owner);
    const refresh = () => store.snapshot().then(
      value => { if (active) { set(value); fail(false); } },
      () => { if (active) fail(true); });
    const stop = store.subscribe(refresh);
    void refresh();
    return () => { active = false; stop(); };
  }, [owner]);
  return { wishes, error };
}

export function DayPicker({ label, day, today, onSelect, past }: {
  label: string; day?: string; today: string; onSelect: (day?: string) => void; past?: boolean;
}) {
  const [open, set] = useState(false);
  const now = Temporal.PlainDate.from(today);
  const chosen = day ? Temporal.PlainDate.from(day) : undefined;
  return (
    <View>
      <Row label={label} icon="calendar" detail={day ? dayLabel(day, true) : '정하기'}
        detailBelow={!!day} onPress={() => set(!open)} />
      {open ? <>
        <MonthCalendar today={now} selected={chosen} initial={chosen ?? now} max={past ? now : undefined}
          onSelect={d => { onSelect(d.toString()); set(false); }} />
        {day && !past ? <Button kind="ghost" label="날짜 지우기" onPress={() => { onSelect(); set(false); }} /> : null}
      </> : null}
    </View>
  );
}

export function SourcePicker({ link, onChange, excluded }: {
  link?: Link; onChange: (v?: Link) => void; excluded?: Set<string>;
}) {
  const { data: tasks } = useTasks();
  const { data: habits } = useHabits();
  const [kind, set] = useState<Link['kind']>();
  const [query, filter] = useState('');
  const [limit, setLimit] = useState(12);
  const list = kind === 'task' ? tasks?.map(v => ({ id: v.id, name: v.title }))
    : habits?.filter(v => !v.archived_at);
  const selected = link?.kind === 'task' ? tasks?.find(v => v.id === link.id)?.title : habits?.find(v => v.id === link?.id)?.name;
  const matches = kind ? list?.filter(v => !excluded?.has(kind + ':' + v.id) && v.name.includes(query.trim())) : undefined;
  return (
    <View style={styles.section}>
      {link ? <Row icon="link" label={selected ?? '연결을 확인할 수 없어요.'} detail="연결 해제" detailBelow
        onPress={() => { onChange(); set(undefined); }} /> : null}
      <View style={styles.wrap}>
        {(['habit', 'task'] as const).map(k => (
          <Chip key={k} label={k === 'habit' ? '습관 연결' : '할 일 연결'} icon={k === 'habit' ? 'repeat' : 'check-square'}
            selected={kind === k} onPress={() => { set(kind === k ? undefined : k); filter(''); setLimit(12); }} />
        ))}
      </View>
      {kind ? <>
        {list && list.length > 10 ? <Field label="이름 검색" value={query} onChangeText={filter} /> : null}
        {!matches?.length ? <Txt variant="small" tone="muted">{matches ? '연결할 항목이 없어요.' : '목록을 확인할 수 없어요.'}</Txt> : null}
        {matches?.slice(0, limit).map(v => (
          <Row key={v.id} label={v.name} radioChecked={v.id === link?.id}
            onPress={() => { onChange({ kind, id: v.id, since: Date.now() }); set(undefined); }} />
        ))}
        {matches && matches.length > limit ? <Action label="더 보기" onPress={() => setLimit(limit + 12)} /> : null}
      </> : null}
    </View>
  );
}
