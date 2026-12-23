import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Divider, Icon, Row, Segmented, Txt } from '@/components/ui';
import { Action, DayPicker, Field } from '@/features/growth/controls';
import { useTheme } from '@/theme';

import * as c from './copy';
import {
  ebookBounds, type EbookFormat, ebookFormat, ebookMark, type EbookNote, ebookTotal, toOriginalPage, validEbookTotal,
} from './ebook';
import { bookProgress, editReadingBook, type ReadingBookPage, type ReadingMode, READING_LIMITS, toReadingPage } from './model';
import { type EditorProps, Notice, s } from './parts';
import { ebookFor, newStamp, useReadingSave } from './useReading';

export function ProgressEditor({ owner, view, show, close, book, date, ebooks }: EditorProps & { book: ReadingBookPage; date?: string }) {
  const { colors } = useTheme();
  const { day, summary } = view;
  const [choosing, choose] = useState(false);
  const [details, expand] = useState(!!date);
  const [selected, select] = useState(book);
  const [when, setWhen] = useState(date ?? day);
  const [mode, setMode] = useState<ReadingMode>('through');
  const [removing, remove] = useState(false);
  const [finishing, askFinish] = useState(false);
  // The page as typed for this format: the bookmark on paper, the e-reader's own page otherwise.
  const start = (item: ReadingBookPage, on: string, kind?: EbookFormat) => {
    const note = ebookFor(owner, ebooks, item.id) ?? undefined;
    // Without the original total an e-book page can't be converted, so don't open on that side.
    const format = kind ?? (item.edition.head.value.totalPages ? ebookFormat(note) : 'paper');
    const bookmark = bookProgress(item, on).atDate;
    const typed = ebookMark(note, on, bookmark);
    return { format, text: format === 'paper' ? String(bookmark) : typed && typed.total === ebookTotal(note) ? String(typed.page) : '' };
  };
  const [{ format, text }] = useState(() => start(book, date ?? day));
  const [input, setInput] = useState(text);
  const [chosen, setFormat] = useState(format);
  const [totalInput, setTotalInput] = useState('');
  const { saving, save, error, setError } = useReadingSave(owner, day, close);
  const { atDate, totalPages, lower, upper, next } = useMemo(() => bookProgress(selected, when), [selected, when]);
  const { title } = selected.edition.head.value;
  const finishedOn = selected.finishedOn.head.value;
  const prior = selected.marks[when]?.head.value;
  const note = ebookFor(owner, ebooks, selected.id);
  const savedTotal = ebookTotal(note ?? undefined);
  const typed = ebookMark(note ?? undefined, when, atDate);
  const onEbook = chosen === 'ebook';
  const newTotal = /^\d{1,6}$/.test(totalInput) && validEbookTotal(Number(totalInput)) ? Number(totalInput) : null;
  const readerTotal = savedTotal ?? newTotal;
  const readerPage = onEbook && /^\d{1,6}$/.test(input) ? Number(input) : null;
  const page = !onEbook ? toReadingPage(mode, input, atDate, totalPages)
    : readerPage === null || !readerTotal || !totalPages ? null : toOriginalPage(readerPage, readerTotal, totalPages);
  const max = upper ?? READING_LIMITS.pages;
  const validDay = (!finishedOn || when <= finishedOn) && when >= (selected.start.head.value.startedOn ?? when);
  const valid = page !== null && page >= lower && page <= max && validDay;
  const remaining = summary?.left ?? 0;
  const excluded = !date && summary && summary.status !== 'complete' && !summary.queue.includes(selected.id);
  const unmeasured = !date && totalPages === null && summary?.pace;
  const canComplete = !date && when === day && validDay && !finishedOn && remaining > 0
    && !excluded && !unmeasured && max > atDate;
  const canFinish = !finishedOn && !next && valid;
  // An e-book page can land on the bookmark that is already there. It is still what she read to.
  const retyped = onEbook && readerPage !== null && (typed?.page !== readerPage || typed.total !== readerTotal);
  const canSave = valid && (page !== atDate || retyped);
  const range = onEbook && readerTotal && totalPages ? ebookBounds(lower, max, readerTotal, totalPages) : null;
  const pageError = !onEbook ? mode === 'percent' && page === null ? c.percentRange : c.bounds(lower, max)
    : readerPage !== null && readerTotal && readerPage > readerTotal ? c.ebookOver(readerTotal)
      : range ? c.ebookRange(range.min, range.max) : c.logError;
  const canRemove = prior != null;
  const changeMode = (value: ReadingMode) => {
    setMode(value);
    setInput(value === 'through' ? String(atDate) : '');
    setError('');
  };
  const changeFormat = (value: EbookFormat) => {
    setFormat(value);
    setMode('through');
    setInput(start(selected, when, value).text);
    setTotalInput('');
    setError('');
  };
  const reset = (item: ReadingBookPage, newDay: string) => {
    // Another day of the same book keeps the format just picked.
    const next = start(item, newDay, item.id === selected.id ? chosen : undefined);
    select(item);
    setWhen(newDay);
    setMode('through');
    setFormat(next.format);
    setInput(next.text);
    if (item.id !== selected.id) setTotalInput('');
    remove(false);
    setError('');
    choose(false);
  };
  // `entry` is the typed page. Buttons that set a bookmark on their own say nothing about the format.
  const annotate = (entry: boolean): EbookNote[] | undefined => {
    if (!entry || note === null) return undefined;
    if (!onEbook) return note && savedTotal !== null && ebookFormat(note) !== 'paper' ? [{ id: selected.id, edit: { format: 'paper' } }] : undefined;
    if (readerPage === null || !readerTotal || page === null) return undefined;
    return [{ id: selected.id, edit: {
      ...(savedTotal === null && { total: readerTotal }), format: 'ebook', mark: { day: when, page: readerPage, total: readerTotal, through: page },
    } }];
  };
  const commit = (through: number | null, finish = false, entry = false) => {
    if (through !== atDate && !selected.marks[when] && Object.keys(selected.marks).length >= READING_LIMITS.marks) {
      setError(c.limitError);
      return;
    }
    void save(() => through === atDate && !finish ? [] : [{
      before: selected, after: editReadingBook(selected, newStamp(day), {
        ...(through !== atDate ? { mark: { day: when, through } } : {}),
        ...(finish ? { finishedOn: when } : {}),
      }),
    }], view.pages, annotate(entry));
  };

  if (choosing) return <>
    {view.active.map(item => <Row key={item.id} label={item.edition.head.value.title}
      radioChecked={item.id === selected.id} detail={c.bookmark(bookProgress(item, day).currentPage)}
      onPress={() => reset(item, day)} />)}
  </>;

  return <>
    <View style={s.between}>
      <View style={[s.tight, s.flex]}>
        <Txt variant="bodyStrong" numberOfLines={2}>{title}</Txt>
        <Txt tone="muted" variant="small" tabular>
          {totalPages ? c.amount(atDate, totalPages) : c.bookmark(atDate)}{typed ? ' · ' + c.ebookAt(typed.page, typed.total) : ''}
        </Txt>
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
      <Button label={c.finish} loading={saving} onPress={() => commit(page, true, true)} />
      <Button label={c.cancel} kind="ghost" onPress={() => { askFinish(false); setError(''); }} />
    </> : <>
      {excluded || unmeasured ? <Txt variant="small" tone="muted">{excluded ? c.outsidePlan : c.unmeasured}</Txt> : null}
      {canComplete ? <Button icon="check" kind="secondary" disabled={saving}
        label={remaining > max - atDate ? c.fullBook : c.todayComplete}
        onPress={() => commit(Math.min(max, atDate + remaining))} /> : null}
      {savedTotal !== null || onEbook ? <Segmented<EbookFormat> options={[
        { value: 'paper', label: c.formats.paper }, { value: 'ebook', label: c.formats.ebook },
      ]} value={chosen} onChange={changeFormat} /> : null}
      {onEbook && !totalPages ? <>
        <Txt variant="small" tone="muted">{c.ebookUnknown}</Txt>
        <Button kind="secondary" label={c.editBook} onPress={() => show({ kind: 'edit', bookId: selected.id })} />
      </> : <>
        {onEbook && savedTotal === null ? <>
          <Field titled label={c.ebookTotal} value={totalInput} maxLength={6} keyboardType="number-pad"
            onChangeText={v => { setTotalInput(v); setError(''); }} />
          <Txt variant="small" tone="muted">{totalInput && newTotal === null ? c.ebookTotalError : c.ebookSetup}</Txt>
        </> : null}
        {!onEbook ? <Segmented<ReadingMode> options={[
          { value: 'through', label: c.through }, { value: 'more', label: c.more },
          ...(totalPages ? [{ value: 'percent' as const, label: c.percent }] : []),
        ]} value={mode} onChange={changeMode} /> : null}
        <View style={s.row}>
          <Field key={chosen + mode + when + selected.id} style={s.flex} label={onEbook ? c.ebookInput : mode === 'through' ? c.inputPage : mode === 'more' ? c.inputMore : c.inputPercent}
            value={input} onChangeText={v => { setInput(v); setError(''); }} maxLength={6} keyboardType={mode === 'percent' ? 'decimal-pad' : 'number-pad'}
            selectTextOnFocus returnKeyType="done" onSubmitEditing={() => { if (canSave) commit(page, false, true); }} />
          <Txt variant="bodyStrong" tone="muted" tabular>
            {onEbook && readerTotal ? '/ ' + c.marks(readerTotal) : mode === 'percent' ? '%' : c.unitPages}
          </Txt>
          <Button label={c.save} disabled={!canSave} loading={saving} onPress={() => commit(page, false, true)} />
        </View>
      </>}
      {onEbook && page !== null ? <Txt variant="smallStrong" tabular>{c.ebookConverted(page)}</Txt> : null}
      {mode === 'percent' || (mode === 'more' && valid) ? <Txt tone="muted" variant="small">
        {page === null ? c.percentHelp : c.converted(page)}
      </Txt> : null}
      <Notice text={error || (!validDay ? c.logError : !valid && input && (!onEbook || (readerTotal && totalPages)) ? pageError
        : valid && page < atDate ? c.correction : next ? c.laterLog : '')} />
      {canFinish && page === totalPages ? <Txt variant="small" tone="muted">{c.lastPage}</Txt> : null}
      {!onEbook && savedTotal === null && note !== null ? <View style={s.row}>
        <Action label={c.ebookStart} onPress={() => changeFormat('ebook')} />
      </View> : null}
      <View style={s.wrap}>
        {!date ? <Action label={when === day ? c.moreLog : c.date(when)} open={details} onPress={() => expand(!details)} /> : null}
        <View style={s.flex} />
        {canFinish ? <Pressable style={[s.row, s.line]} accessibilityRole="button" accessibilityLabel={c.finish}
          disabled={saving} onPress={() => { if (totalPages !== null && page < totalPages) askFinish(true); else commit(page, true, true); }}>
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
  </>;
}
