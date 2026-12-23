import { type ReactNode, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Divider, Icon, Row, Segmented, Txt } from '@/components/ui';
import { Action, DayPicker, Field } from '@/features/growth/controls';
import { useTheme } from '@/theme';

import * as c from './copy';
import { bookProgress, editReadingBook, type ReadingBookPage, type ReadingMode, READING_LIMITS, toReadingPage } from './model';
import { type EditorProps, Notice, s } from './parts';
import { newStamp, useReadingSave } from './useReading';

export function ProgressEditor({ owner, view, close, book, date, link }: EditorProps & {
  book: ReadingBookPage; date?: string; link?: ReactNode;
}) {
  const { colors } = useTheme();
  const { day, summary } = view;
  const [choosing, choose] = useState(false);
  const [details, expand] = useState(!!date);
  const [selected, select] = useState(book);
  const [when, setWhen] = useState(date ?? day);
  const [mode, setMode] = useState<ReadingMode>('through');
  const [removing, remove] = useState(false);
  const [finishing, askFinish] = useState(false);
  const [input, setInput] = useState(() => String(bookProgress(book, date ?? day).atDate));
  const { saving, save, error, setError } = useReadingSave(owner, day, close);
  const { atDate, totalPages, lower, upper, next } = useMemo(() => bookProgress(selected, when), [selected, when]);
  const { title } = selected.edition.head.value;
  const finishedOn = selected.finishedOn.head.value;
  const prior = selected.marks[when]?.head.value;
  const page = toReadingPage(mode, input, atDate, totalPages);
  const max = upper ?? READING_LIMITS.pages;
  const validDay = (!finishedOn || when <= finishedOn) && when >= (selected.start.head.value.startedOn ?? when);
  const valid = page !== null && page >= lower && page <= max && validDay;
  const remaining = summary?.left ?? 0;
  const excluded = !date && summary && summary.status !== 'complete' && !summary.queue.includes(selected.id);
  const unmeasured = !date && totalPages === null && summary?.pace;
  const canComplete = !date && when === day && validDay && !finishedOn && remaining > 0
    && !excluded && !unmeasured && max > atDate;
  const canFinish = !finishedOn && !next && valid;
  const canSave = valid && page !== atDate;
  const canRemove = prior != null;
  const footer = input === (mode === 'through' ? String(atDate) : '') ? link : null;
  const changeMode = (value: ReadingMode) => {
    setMode(value);
    setInput(value === 'through' ? String(atDate) : '');
    setError('');
  };
  const reset = (item: ReadingBookPage, newDay: string) => {
    select(item);
    setWhen(newDay);
    setMode('through');
    setInput(String(bookProgress(item, newDay).atDate));
    remove(false);
    setError('');
    choose(false);
  };
  const commit = (through: number | null, finish = false) => {
    if (!selected.marks[when] && Object.keys(selected.marks).length >= READING_LIMITS.marks) {
      setError(c.limitError);
      return;
    }
    void save(() => [{
      before: selected, after: editReadingBook(selected, newStamp(day), {
        ...(through !== atDate ? { mark: { day: when, through } } : {}),
        ...(finish ? { finishedOn: when } : {}),
      }),
    }], view.pages);
  };

  if (choosing) return <>
    {view.active.map(item => <Row key={item.id} label={item.edition.head.value.title}
      radioChecked={item.id === selected.id} detail={c.bookmark(bookProgress(item, day).currentPage)}
      onPress={() => reset(item, day)} />)}
    {footer}
  </>;

  return <>
    <View style={s.between}>
      <View style={[s.tight, s.flex]}>
        <Txt variant="bodyStrong" numberOfLines={2}>{title}</Txt>
        <Txt tone="muted" variant="small" tabular>{totalPages ? c.amount(atDate, totalPages) : c.bookmark(atDate)}</Txt>
      </View>
      {!date && view.active.length > 1 ? <Button label={c.selectBook} kind="ghost" onPress={() => choose(true)} /> : null}
    </View>
    {removing ? <>
      <Txt>{c.deleteCheck}</Txt>
      <Notice text={error} />
      <Button label={c.confirmDelete} loading={saving} onPress={() => commit(null)} />
      <Button label={c.cancel} kind="ghost" onPress={() => remove(false)} />
    </> : finishing ? <>
      <Txt>{c.finishCheck}</Txt>
      <Notice text={error} />
      <Button label={c.finish} loading={saving} onPress={() => commit(page, true)} />
      <Button label={c.cancel} kind="ghost" onPress={() => { askFinish(false); setError(''); }} />
    </> : <>
      {excluded || unmeasured ? <Txt variant="small" tone="muted">{excluded ? c.outsidePlan : c.unmeasured}</Txt> : null}
      {canComplete ? <Button icon="check" kind="secondary" disabled={saving}
        label={remaining > max - atDate ? c.fullBook : c.todayComplete}
        onPress={() => commit(Math.min(max, atDate + remaining))} /> : null}
      <Segmented<ReadingMode> options={[
        { value: 'through', label: c.through }, { value: 'more', label: c.more },
        ...(totalPages ? [{ value: 'percent' as const, label: c.percent }] : []),
      ]} value={mode} onChange={changeMode} />
      <View style={s.row}>
        <Field key={mode + when + selected.id} style={s.flex} label={mode === 'through' ? c.inputPage : mode === 'more' ? c.inputMore : c.inputPercent}
          value={input} onChangeText={v => { setInput(v); setError(''); }} maxLength={6} keyboardType={mode === 'percent' ? 'decimal-pad' : 'number-pad'}
          selectTextOnFocus returnKeyType="done" onSubmitEditing={() => { if (canSave) commit(page); }} />
        <Txt variant="bodyStrong" tone="muted">{mode === 'percent' ? '%' : c.unitPages}</Txt>
        <Button label={c.save} disabled={!canSave} loading={saving} onPress={() => commit(page)} />
      </View>
      {mode === 'percent' || (mode === 'more' && valid) ? <Txt tone="muted" variant="small">
        {page === null ? c.percentHelp : c.converted(page)}
      </Txt> : null}
      <Notice text={error || (!validDay ? c.logError : !valid && input ? mode === 'percent' && page === null ? c.percentRange : c.bounds(lower, max)
        : valid && page < atDate ? c.correction : next ? c.laterLog : '')} />
      {canFinish && page === totalPages ? <Txt variant="small" tone="muted">{c.lastPage}</Txt> : null}
      <View style={s.wrap}>
        {!date ? <Action label={when === day ? c.moreLog : c.date(when)} open={details} onPress={() => expand(!details)} /> : null}
        <View style={s.flex} />
        {canFinish ? <Pressable style={[s.row, s.line]} accessibilityRole="button" accessibilityLabel={c.finish}
          disabled={saving} onPress={() => { if (totalPages !== null && page < totalPages) askFinish(true); else commit(page, true); }}>
          <Icon name="check-circle" color={colors.accentText} size={18} />
          <Txt tone="accent" variant="bodyStrong">{c.finish}</Txt>
        </Pressable> : null}
      </View>
      {details ? <>
        <Divider />
        <DayPicker label={c.logDate} day={when} today={day} past onSelect={d => d && reset(selected, d)} />
        {canRemove ? <Button kind="ghost" label={c.deleteLog} onPress={() => remove(true)} /> : null}
      </> : null}
    </>}
    {footer}
  </>;
}
