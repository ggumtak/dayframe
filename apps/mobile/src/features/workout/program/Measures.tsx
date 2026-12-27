import { memo, useRef } from 'react';
import { FlatList, Pressable, ScrollView, TextInput, View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { formatDate, Temporal } from '@/lib/dates';
import { radius, space, useTheme } from '@/theme';
import { maxFields, type OneRM, type Readiness, readinessFields, validMeasurement } from '../../../../../../packages/shared/workoutProgram';
import { Action, styles, useNewest } from '../Controls';
import { uid } from '../model';
import { copy, liftNames, scoreNames } from './copy';

type ScoreField = typeof readinessFields[number] | 'bodyweightKg';
const Stepper = memo(function Stepper({ field, value, hint, set }: {
  field: ScoreField; value?: number; hint?: number; set: (next: (now?: number) => number | undefined) => void;
}) {
  const { colors } = useTheme();
  const weight = field === 'bodyweightKg';
  const name = weight ? copy.body : scoreNames[field];
  const base = hint ?? (weight ? 60 : 5), current = value ?? base;
  const change = (step: number) => set((now = base) => Math.min(weight ? 2000 : 10, Math.max(weight ? 0.1 : 1,
    Math.round((now + step) * 10) / 10)));
  const jump = (step: number) => <Pressable style={styles.action} accessibilityRole="button"
    accessibilityLabel={name + ' ' + (step > 0 ? '+' : '') + step} onPress={() => change(step)}>
    <Txt variant="smallStrong" tone="muted">{step > 0 ? '+' : ''}{step}</Txt>
  </Pressable>;
  return <View style={[styles.row, { gap: 0, flexWrap: 'wrap' }]}>
    <Txt style={{ flex: 1, minWidth: 50 }} variant="bodyStrong">{name}</Txt>
    {weight && jump(-5)}
    <Action label={name + ' ' + copy.down} icon="minus" run={() => change(weight ? -0.1 : -1)} />
    <Pressable onPress={() => set(now => now === undefined ? base : undefined)} accessibilityRole="button"
      accessibilityState={{ selected: value !== undefined }} accessibilityLabel={name + ' ' + (value === undefined ? current : copy.reset)}
      style={{ minHeight: 48, minWidth: 64, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ padding: space.xs, minWidth: 60, borderRadius: radius.md,
        backgroundColor: value === undefined ? colors.surfaceMuted : colors.accentSoft }}>
        <Txt tabular variant="bodyStrong" tone={value === undefined ? 'muted' : 'accent'} style={{ textAlign: 'center' }}>
          {value ?? hint ?? copy.gap}{weight ? ' ' + copy.kilogram : ''}
        </Txt>
      </View>
    </Pressable>
    <Action label={name + ' ' + copy.up} icon="plus" run={() => change(weight ? 0.1 : 1)} />
    {weight && jump(5)}
  </View>;
});

export function ReadinessSheet({ hints, date, before, busy, close, save }: {
  hints: Partial<Readiness>; date: string; before?: Readiness; busy: boolean; close: () => void; save: (value: Readiness) => void;
}) {
  const { id, date: day, ...known } = before ?? { id: uid(), date };
  const [values, set, now] = useNewest<Partial<Readiness>>(known);
  const row = (key: ScoreField) => <Stepper key={key} field={key} hint={hints[key]} value={values[key]}
    set={change => {
      const n = change(now.current[key]), next = { ...now.current, [key]: n };
      if (n === undefined) delete next[key];
      set(next);
    }} />;
  return <Sheet visible onClose={close} title={copy.readiness}>
    <ScrollView>
      <Txt variant="small" tone="muted">{copy.readinessHint}</Txt>
      {row('bodyweightKg')}
      <Divider />
      <Txt variant="smallStrong" tone="muted" style={{ marginTop: space.sm }}>{copy.scores}</Txt>
      {readinessFields.map(row)}
    </ScrollView>
    <View style={[styles.row, { gap: space.sm, marginTop: space.md }]}>
      <Button style={styles.fill} kind="secondary" label={copy.cancel} disabled={busy} onPress={close} />
      <Button style={styles.fill} kind="secondary" label={copy.save} disabled={busy || !Object.keys(values).length}
        onPress={() => save({ id, date: day, ...now.current })} />
    </View>
  </Sheet>;
}

export function MaxSheet({ entries, date, close, save, busy }: {
  entries: OneRM[]; date: string; close: () => void; busy: boolean; save: (value: OneRM, before?: OneRM) => void;
}) {
  const { colors } = useTheme();
  const [values, set, valuesNow] = useNewest<Partial<Record<typeof maxFields[number], string>>>({});
  const [editing, choose, editingNow] = useNewest<OneRM | undefined>(undefined);
  const list = useRef<FlatList<OneRM>>(null);
  const said = (day: string) => formatDate(Temporal.PlainDate.from(day), Temporal.PlainDate.from(date));
  const edit = (entry?: OneRM) => {
    choose(entry);
    set(Object.fromEntries(maxFields.map(k => [k, String(entry?.[k] ?? '')])));
    list.current?.scrollToOffset({ offset: 0 });
  };
  const valid = maxFields.every(f => !values[f] || validMeasurement(+values[f]));
  const submit = () => {
    const values = valuesNow.current, before = editingNow.current;
    const written = maxFields.filter(f => values[f]);
    if (!written.length || !written.every(f => validMeasurement(+values[f]!))) return;
    save({ ...Object.fromEntries(written.map(f => [f, +values[f]!])), id: before?.id ?? uid(), date: before?.date ?? date }, before);
  };
  return <Sheet visible onClose={close} title={copy.maxTitle}>
    <FlatList ref={list} data={entries} keyExtractor={item => item.id} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={styles.stack}>
        <Txt variant="small" tone="muted">{said(editing?.date ?? date)} · {editing ? copy.editMax : copy.maxHint}</Txt>
        {maxFields.map(field => <View key={field} style={styles.row}>
          <Txt variant="bodyStrong" style={styles.fill}>{liftNames[field]}</Txt>
          <TextInput accessibilityLabel={liftNames[field]} inputMode="decimal" value={values[field] ?? ''}
            style={[styles.input, { width: 110, textAlign: 'right', color: colors.text, backgroundColor: colors.surfaceMuted }]}
            maxLength={8} placeholder={copy.gap} placeholderTextColor={colors.textMuted}
            onChangeText={s => { if (/^\d*([.,]\d*)?$/.test(s)) set({ ...valuesNow.current, [field]: s.replace(',', '.') }); }} />
          <Txt tone="muted">{copy.kilogram}</Txt>
        </View>)}
        {!valid && <Txt tone="danger">{copy.badNumber}</Txt>}
        <View style={styles.row}>
          {editing && <Button label={copy.cancel} kind="ghost" disabled={busy} onPress={() => edit()} />}
          <Button style={styles.fill} label={copy.save} disabled={busy || !valid || !maxFields.some(f => values[f])}
            onPress={submit} />
        </View>
        <Txt variant="section" style={{ marginTop: space.md }}>{copy.previous}</Txt>
      </View>}
      ListEmptyComponent={<Txt tone="muted">{copy.empty}</Txt>}
      renderItem={({ item }) => <View style={{ paddingVertical: space.sm }}>
        <View style={styles.row}>
          <View style={[styles.fill, styles.stack]}>
            <Txt variant="smallStrong" tone="muted">{said(item.date)}</Txt>
            <View style={styles.wrap}>
              {maxFields.filter(f => item[f]).map(f => <Txt key={f} variant="smallStrong" tabular>
                {liftNames[f]} {item[f]} {copy.kilogram}
              </Txt>)}
            </View>
          </View>
          <Action icon="edit-3" label={said(item.date) + ' ' + copy.editMax} run={() => edit(item)} />
        </View>
        <Divider />
      </View>} />
  </Sheet>;
}
