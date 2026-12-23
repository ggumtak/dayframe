import { type ReactNode, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Divider, Icon, Row, Txt } from '@/components/ui';
import { Action, DayPicker, Field } from '@/features/growth/controls';
import { radius, space, useTheme } from '@/theme';

import * as c from './copy';
import {
  ebookBounds, ebookFormat, ebookMark, type EbookNote, ebookStart, ebookTotal, toOriginalPage, validEbookTotal,
} from './ebook';
import { bookProgress, editReadingBook, type ReadingBookPage, type ReadingMode, READING_LIMITS, toReadingPage } from './model';
import { type EditorProps, Notice, s } from './parts';
import { ebookFor, newStamp, useReadingSave } from './useReading';

/** One flat choice. Every way to say how far she read stands in the open, e-book included. */
type Way = ReadingMode | 'ebook';
const titles: Record<Way, string> = { through: c.inputPage, ebook: c.ebookInput, more: c.inputMore, percent: c.inputPercent };

function Ways({ value, options, onChange }: { value: Way; options: Way[]; onChange: (way: Way) => void }) {
  const { colors } = useTheme();
  return <View style={s.group} accessibilityRole="radiogroup" accessibilityLabel={c.wayTitle}>
    <Txt variant="smallStrong" tone="muted">{c.wayTitle}</Txt>
    <View style={styles.ways}>
      {options.map(way => {
        const chosen = way === value;
        // The label wraps instead of shrinking, so it stays readable at large text sizes.
        return <Pressable key={way} accessibilityRole="radio" accessibilityLabel={c.ways[way]} aria-checked={chosen}
          onPress={() => { if (!chosen) onChange(way); }} style={({ pressed }) => [styles.way, {
            backgroundColor: chosen ? colors.accentSoft : colors.surface, borderColor: chosen ? colors.accent : colors.border,
          }, pressed && { opacity: 0.6 }]}>
          <Txt variant="smallStrong" tone={chosen ? 'accent' : 'default'} style={styles.wayText}>{c.ways[way]}</Txt>
        </Pressable>;
      })}
    </View>
  </View>;
}

export function ProgressEditor({ owner, view, show, close, book, date, ebooks, link }: EditorProps & {
  book: ReadingBookPage; date?: string; link?: ReactNode;
}) {
  const { colors } = useTheme();
  const { day, summary } = view;
  const [choosing, choose] = useState(false);
  const [details, expand] = useState(!!date);
  const [selected, select] = useState(book);
  const [when, setWhen] = useState(date ?? day);
  const [removing, remove] = useState(false);
  const [finishing, askFinish] = useState(false);
  // What the box starts with: the bookmark on paper, the e-reader's own page and total otherwise.
  const start = (item: ReadingBookPage, on: string, kind?: Way) => {
    const note = ebookFor(owner, ebooks, item.id) ?? undefined;
    // Without the original total an e-book page can't be converted, so don't open on that side.
    const way: Way = kind ?? (item.edition.head.value.totalPages && ebookFormat(note) === 'ebook' ? 'ebook' : 'through');
    const bookmark = bookProgress(item, on).atDate;
    return { way, total: ebookTotal(note)?.toString() ?? '', text: way === 'through' ? String(bookmark)
      : way === 'ebook' ? ebookStart(note, on, bookmark, item.edition.head.value.totalPages)?.toString() ?? '' : '' };
  };
  const [opened] = useState(() => start(book, date ?? day));
  const [way, setWay] = useState(opened.way);
  const [input, setInput] = useState(opened.text);
  const [totalInput, setTotalInput] = useState(opened.total);
  const { saving, save, error, setError } = useReadingSave(owner, day, close,
    text => show({ kind: 'finished', bookId: selected.id, text }));
  const { atDate, totalPages, lower, upper, next } = useMemo(() => bookProgress(selected, when), [selected, when]);
  const { title } = selected.edition.head.value;
  const finishedOn = selected.finishedOn.head.value;
  const prior = selected.marks[when]?.head.value;
  const note = ebookFor(owner, ebooks, selected.id);
  const savedTotal = ebookTotal(note ?? undefined);
  const typed = ebookMark(note ?? undefined, when, atDate);
  const onEbook = way === 'ebook';
  const readerTotal = /^\d{1,6}$/.test(totalInput) && validEbookTotal(Number(totalInput)) ? Number(totalInput) : null;
  const readerPage = onEbook && /^\d{1,6}$/.test(input) ? Number(input) : null;
  const page = !onEbook ? toReadingPage(way, input, atDate, totalPages)
    : readerPage === null || !readerTotal || !totalPages ? null : toOriginalPage(readerPage, readerTotal, totalPages);
  const max = upper ?? READING_LIMITS.pages;
  const validDay = (!finishedOn || when <= finishedOn) && when >= (selected.start.head.value.startedOn ?? when);
  const valid = page !== null && page >= lower && page <= max && validDay;
  const remaining = summary?.left ?? 0;
  const goal = Math.min(max, atDate + remaining);
  const excluded = !date && summary && summary.status !== 'complete' && !summary.queue.includes(selected.id);
  const unmeasured = !date && totalPages === null && summary?.pace;
  const canComplete = !date && when === day && validDay && !finishedOn && remaining > 0
    && !excluded && !unmeasured && max > atDate;
  const canFinish = !finishedOn && !next && valid;
  // An e-book page can land on the bookmark that is already there. It is still what she read to.
  const retyped = onEbook && readerPage !== null && (typed?.page !== readerPage || typed.total !== readerTotal);
  const canSave = valid && (page !== atDate || retyped);
  // On the e-book side a page number always means the one on her e-reader.
  const readerGoal = onEbook && readerTotal && totalPages ? ebookBounds(goal, totalPages, readerTotal, totalPages)?.min : undefined;
  const range = onEbook && readerTotal && totalPages ? ebookBounds(lower, max, readerTotal, totalPages) : null;
  const pageError = !onEbook ? way === 'percent' && page === null ? c.percentRange : c.bounds(lower, max)
    : readerPage !== null && readerTotal && readerPage > readerTotal ? c.ebookOver(readerTotal)
      : range ? c.ebookRange(range.min, range.max) : c.logError;
  const canRemove = prior != null;
  // Leaving drops what was typed, so the way out shows only while both boxes are as they opened.
  const opening = start(selected, when, way).text;
  const footer = input === opening && totalInput === (savedTotal?.toString() ?? '') ? link : null;
  const change = (value: Way) => {
    setWay(value);
    setInput(start(selected, when, value).text);
    setError('');
  };
  const reset = (item: ReadingBookPage, newDay: string) => {
    // Another day of the same book stays on the e-book side.
    const next = start(item, newDay, item.id !== selected.id ? undefined : onEbook ? 'ebook' : 'through');
    select(item);
    setWhen(newDay);
    setWay(next.way);
    setInput(next.text);
    if (item.id !== selected.id) setTotalInput(next.total);
    remove(false);
    setError('');
    choose(false);
  };
  // 'page' saves the typed page. 'goal' is the one-tap button: it names no e-reader page, but keeps a total typed beside it.
  const annotate = (by?: 'page' | 'goal'): EbookNote[] | undefined => {
    if (!by || note === null) return undefined;
    if (by === 'goal') {
      return onEbook && readerTotal && savedTotal !== readerTotal
        ? [{ id: selected.id, edit: { total: readerTotal, format: 'ebook' } }] : undefined;
    }
    if (!onEbook) return note && savedTotal !== null && ebookFormat(note) !== 'paper' ? [{ id: selected.id, edit: { format: 'paper' } }] : undefined;
    if (readerPage === null || !readerTotal || page === null) return undefined;
    return [{ id: selected.id, edit: {
      ...(savedTotal !== readerTotal && { total: readerTotal }), format: 'ebook', mark: { day: when, page: readerPage, total: readerTotal, through: page },
    } }];
  };
  const commit = (through: number | null, finish = false, by?: 'page' | 'goal') => {
    if (through !== atDate && !selected.marks[when] && Object.keys(selected.marks).length >= READING_LIMITS.marks) {
      setError(c.limitError);
      return;
    }
    void save(() => through === atDate && !finish ? [] : [{
      before: selected, after: editReadingBook(selected, newStamp(day), {
        ...(through !== atDate ? { mark: { day: when, through } } : {}),
        ...(finish ? { finishedOn: when } : {}),
      }),
    }], view.pages, annotate(by));
  };
  const submit = () => { if (canSave) commit(page, false, 'page'); };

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
      <Button label={c.finish} loading={saving} onPress={() => commit(page, true, 'page')} />
      <Button label={c.cancel} kind="ghost" onPress={() => { askFinish(false); setError(''); }} />
    </> : <>
      {excluded || unmeasured ? <Txt variant="small" tone="muted">{excluded ? c.outsidePlan : c.unmeasured}</Txt> : null}
      {canComplete ? <Button icon="check" kind="secondary" disabled={saving}
        label={readerGoal ? goal === totalPages ? c.fullBookEbook(readerGoal) : c.todayCompleteEbook(readerGoal)
          : goal === totalPages ? c.fullBook(goal) : c.todayComplete(goal)} onPress={() => commit(goal, false, 'goal')} /> : null}
      <Ways value={way} onChange={change} options={[
        'through', ...(note !== null ? ['ebook' as const] : []), 'more', ...(totalPages ? ['percent' as const] : []),
      ]} />
      {onEbook && !totalPages ? <>
        <Txt variant="small" tone="muted">{c.ebookUnknown}</Txt>
        <Button kind="secondary" label={c.fillTotal} onPress={() => show({ kind: 'edit', bookId: selected.id })} />
      </> : <>
        {!onEbook ? <Txt variant="smallStrong" tone="muted" style={styles.title}>{titles[way]}</Txt> : null}
        <View style={styles.entry}>
          <Field titled={onEbook} key={way + when + selected.id} style={s.flex} label={titles[way]} placeholder=""
            value={input} onChangeText={v => { setInput(v); setError(''); }} maxLength={6} keyboardType={way === 'percent' ? 'decimal-pad' : 'number-pad'}
            selectTextOnFocus returnKeyType="done" onSubmitEditing={submit} />
          {onEbook ? <Field titled style={s.flex} label={c.ebookTotalShort} value={totalInput} maxLength={6} keyboardType="number-pad"
            selectTextOnFocus returnKeyType="done" onSubmitEditing={submit} onChangeText={v => {
              setTotalInput(v);
              // The page it opened with was counted in the old total. Kept, it would offer another bookmark.
              if (input === opening) setInput('');
              setError('');
            }} /> : <>
            <Txt variant="bodyStrong" tone="muted" style={styles.unit}>{way === 'percent' ? '%' : c.unitPages}</Txt>
            <Button label={c.save} disabled={!canSave} loading={saving} onPress={() => commit(page, false, 'page')} />
          </>}
        </View>
        {onEbook ? <View style={s.between}>
          <Txt variant={page !== null ? 'bodyStrong' : 'small'} tone={page !== null ? 'default' : 'muted'} style={s.flex} tabular>
            {page !== null ? c.ebookConverted(page) : readerTotal ? '' : totalInput ? c.ebookTotalError : c.ebookSetup}
          </Txt>
          <Button label={c.save} disabled={!canSave} loading={saving} onPress={() => commit(page, false, 'page')} />
        </View> : null}
      </>}
      {way === 'percent' || (way === 'more' && valid) ? <Txt tone="muted" variant="small">
        {page === null ? c.percentHelp : c.converted(page)}
      </Txt> : null}
      <Notice text={error || (!validDay ? c.logError : !valid && input && (!onEbook || (readerTotal && totalPages)) ? pageError
        : valid && page < atDate ? c.correction : next ? c.laterLog : '')} />
      {canFinish && page === totalPages ? <Txt variant="small" tone="muted">{c.lastPage}</Txt> : null}
      <View style={s.wrap}>
        {!date ? <Action label={when === day ? c.moreLog : c.date(when)} open={details} onPress={() => expand(!details)} /> : null}
        <View style={s.flex} />
        {canFinish ? <Pressable style={[s.row, s.line]} accessibilityRole="button" accessibilityLabel={c.finish}
          disabled={saving} onPress={() => { if (totalPages !== null && page < totalPages) askFinish(true); else commit(page, true, 'page'); }}>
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

const styles = StyleSheet.create({
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Two a row. A label too long for half the width takes a row of its own instead of breaking a word.
  way: { flexGrow: 1, minWidth: '45%', maxWidth: '100%', minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md,
    paddingVertical: space.sm, alignItems: 'center', justifyContent: 'center' },
  wayText: { textAlign: 'center' },
  entry: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  title: { marginBottom: -space.sm },
  unit: { paddingBottom: 14 },
});
