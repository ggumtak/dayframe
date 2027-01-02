import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, Icon, IconButton, ProgressBar, Row, safeBack, Screen, Txt } from '@/components/ui';
import { AssistantButton } from '@/features/ai/assistantSource';
import { Action } from '@/features/growth/controls';
import { useAddShortcut } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { space, useTheme } from '@/theme';

import * as c from './copy';
import { readingBook, type ReadingBookPage, type ReadingSummary, type ReadingView } from './model';
import { PageSteps } from './PageSteps';
import { Heading, type Panel, ReadingState, s } from './parts';
import { ReadingSheet } from './ReadingSheet';
import { useReading } from './useReading';

type Open = (panel: Panel) => void;

function MonthCard({ summary, open }: { summary: ReadingSummary; open: Open }) {
  const { goal, finishedBookIds, day, daysLeft } = summary;
  const count = finishedBookIds.length;
  const { colors } = useTheme();
  return <Card style={s.group}>
    <View style={s.between}>
      <View style={s.tight}>
        <Txt variant="smallStrong" tone="muted">{c.month(day)} · {c.monthGoal}</Txt>
        <Txt variant="title" tabular>{c.quota(count, goal.targetBooks)}</Txt>
      </View>
      <Action label={c.editGoal} onPress={() => open({ kind: 'goal' })} />
    </View>
    <View style={{ flexDirection: 'row', gap: space.xs }} accessible accessibilityLabel={c.monthProgress(count, goal.targetBooks)}>
      {goal.targetBooks <= 12 ? Array.from({ length: goal.targetBooks }, (_, i) =>
        <View key={i} style={{ height: 6, flex: 1, borderRadius: 3, backgroundColor: i < count ? colors.accent : colors.border }} />)
        : <View style={s.flex}><ProgressBar value={count / goal.targetBooks} /></View>}
    </View>
    <View style={s.between}>
      {summary.status === 'behind' && summary.anchor !== day ? <Pressable accessibilityRole="button" accessibilityLabel={c.status.behind}
        onPress={() => open({ kind: 'goal' })} style={({ pressed }) => [s.own, s.row, { minHeight: 44, gap: space.xs }, pressed && { opacity: 0.6 }]}>
        <Txt variant="smallStrong" tone="accent" style={{ flexShrink: 1 }}>{c.status.behind}</Txt>
        <Icon name="chevron-right" size={15} color={colors.accentText} />
      </Pressable> : <Txt variant="smallStrong" style={s.flex} tone={summary.status === 'complete' ? 'accent' : 'muted'}>
        {summary.status === 'behind' ? c.gentleStart : c.status[summary.status]}
      </Txt>}
      {summary.status !== 'complete' ? <Txt variant="small" tone="faint" tabular>{c.remainingDays(daysLeft)}</Txt> : null}
    </View>
  </Card>;
}

function DailyCard({ owner, view, open }: { owner: string; view: ReadingView; open: Open }) {
  const { summary, recent } = view;
  if (!summary || !recent || summary.status === 'complete') return null;
  const { target, creditedPages, left, pace } = summary;
  const book = readingBook(recent);
  const through = Math.min(book.currentPage + left, book.totalPages ?? book.currentPage + left);
  const measurable = book.totalPages !== null || !pace;
  const review = summary.status === 'confirmFinish' || book.totalPages === book.currentPage;
  return <Card style={s.stack}>
    <View style={s.between}>
      <Txt variant="smallStrong" tone="muted">{c.todayPages}</Txt>
      {target > 0 ? <Txt tone="accent" variant="smallStrong" tabular>{c.amount(creditedPages, target)}</Txt> : null}
    </View>
    <View style={s.tight}>
      <Txt variant={left ? 'title' : 'heading'} tabular>
        {review ? c.status.confirmFinish : left ? c.toGo(left) : c.todayDone}
      </Txt>
      <Txt variant="bodyStrong" numberOfLines={2}>{book.title}</Txt>
      <Txt tone="muted" variant="small" tabular>
        {left && measurable && !review ? c.todayRange(book.currentPage, through)
          : book.totalPages ? c.amount(book.currentPage, book.totalPages) : c.bookmark(book.currentPage)}
        {book.totalPages ? '' : ' · ' + c.unknownPages}
      </Txt>
    </View>
    {target ? <ProgressBar value={creditedPages / target} height={4} /> : null}
    <PageSteps key={book.id} owner={owner} day={view.day} book={recent} />
    {left > through - book.currentPage && measurable && !review
      ? <Txt variant="small" tone="muted">{c.split(left - (through - book.currentPage))}</Txt> : null}
    {summary.status === 'unknownTotal' ? <Txt variant="small" tone="muted">{c.unknownHelp}</Txt>
      : !measurable ? <Txt variant="small" tone="muted">{c.unmeasured}</Txt>
      : summary.missingBooks || summary.unknownBookIds.length ? <Txt variant="small" tone="muted">{c.missingHelp}</Txt> : null}
    {pace?.capped && left ? <Txt variant="small" tone="muted">{c.capped(pace.required, pace.cap)}</Txt> : null}
    <Button label={c.log} icon="bookmark" kind={left || review ? 'primary' : 'secondary'}
      onPress={() => open({ kind: 'log', bookId: book.id })} />
  </Card>;
}

function BookRow({ page, open }: { page: ReadingBookPage; open: Open }) {
  const { colors } = useTheme();
  const info = readingBook(page);
  const { id, title, author, currentPage, totalPages } = info;
  const manage = () => open({ kind: 'manage', bookId: id });
  const log = () => open({ kind: 'log', bookId: id });
  return <View style={s.row}>
    <Pressable style={[s.flex, s.line, s.tight]} accessibilityRole="button" accessibilityLabel={title}
      onPress={info.status === 'paused' ? manage : !totalPages ? () => open({ kind: 'edit', bookId: id }) : log}>
      <Txt variant="bodyStrong" numberOfLines={2}>{title}</Txt>
      <Txt variant="small" tone="muted" numberOfLines={1} tabular>
        {totalPages ? c.amount(currentPage, totalPages) : c.unknownPages}{author ? ' · ' + author : ''}
      </Txt>
      {totalPages ? <ProgressBar value={currentPage / totalPages} height={3} /> : null}
    </Pressable>
    <IconButton name="more-horizontal" label={c.manageBook(title)} color={colors.textMuted} onPress={manage} />
  </View>;
}

function Dashboard({ owner, view, show }: { owner: string; view: ReadingView; show: Open }) {
  const { colors } = useTheme();
  const { summary, active, paused, conflicts, finished } = view;
  const [limit, more] = useState(10);
  const add = () => show({ kind: 'add' });
  useAddShortcut(add);
  const [pausedLimit, morePaused] = useState(10);
  return <ScreenKeyboardAvoid><ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
    {conflicts.length ? <Card style={s.compact}>
      <Row icon="copy" label={c.review} detail={String(conflicts.length)} onPress={() => show({ kind: 'review' })} />
    </Card> : null}
    {summary ? <MonthCard summary={summary} open={show} /> : <Card style={s.stack}>
      <Icon name="book-open" size={26} color={colors.accentText} />
      <Txt variant="heading">{c.summaryEmpty}</Txt>
      <Button label={c.startGoal} onPress={() => show({ kind: 'goal' })} />
    </Card>}
    <DailyCard owner={owner} view={view} open={show} />
    {!active.length ? <Card style={s.stack}>
      <Txt variant="bodyStrong">{summary ? c.queue : c.firstBook}</Txt>
      {summary?.status !== 'complete' ? <Txt tone="muted">{c.noBooks}</Txt> : null}
      <Button kind={summary && summary.status !== 'complete' ? 'primary' : 'secondary'}
        label={c.addBook} icon="plus" onPress={add} />
    </Card> : <Card style={s.group}>
      <Heading title={c.queue} action={<View style={[s.row, s.actions]}>
        {active.length > 1 ? <Action label={c.reorder} onPress={() => show({ kind: 'order' })} /> : null}
        <Action label={c.addBook} onPress={add} />
      </View>} />
      {active.slice(0, limit).map((page, i) => <View key={page.id}>
        {i ? <Divider /> : null}
        {summary?.queue.length === i ? <Txt tone="muted" variant="smallStrong">{c.later}</Txt> : null}
        <BookRow page={page} open={show} />
      </View>)}
      {active.length > limit ? <Button kind="ghost" label={c.moreBooks} onPress={() => more(n => n + 10)} /> : null}
      {summary?.missingBooks ? <Txt variant="small" tone="muted">{c.unchosen(summary.missingBooks)}</Txt> : null}
    </Card>}
    {paused.length ? <Card style={s.group}>
      <Heading title={c.paused} />
      {paused.slice(0, pausedLimit).map(page => <BookRow key={page.id} page={page} open={show} />)}
      {paused.length > pausedLimit ? <Button kind="ghost" label={c.moreBooks} onPress={() => morePaused(n => n + 10)} /> : null}
    </Card> : null}
    <Card style={s.compact}><Row label={c.history} icon="clock" detail={c.finished + ' ' + c.bookCount(finished.length)}
      onPress={() => show({ kind: 'history' })} /></Card>
  </ScrollView></ScreenKeyboardAvoid>;
}

/** `bookId`: opened by a search result, with that book's sheet up. */
export function ReadingScreen({ owner, bookId }: { owner: string; bookId?: string }) {
  const { colors } = useTheme();
  const day = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const state = useReading(owner, day);
  const [sheet, setSheet] = useState<{ view: ReadingView; initial: Panel }>();
  const [linked, setLinked] = useState(bookId);
  if (linked && state.view) {
    setLinked(undefined);
    if (state.view.books.has(linked)) setSheet({ initial: { kind: 'manage', bookId: linked }, view: state.view });
  }
  const show = (initial: Panel) => { if (state.view) setSheet({ initial, view: state.view }); };
  return <Screen>
    <Header title={c.title} left={<IconButton name="arrow-left" label={c.back} onPress={safeBack} />}
      right={<View style={s.row}>
        {state.view ? <IconButton name="clock" label={c.allHistory} onPress={() => show({ kind: 'history' })} color={colors.textMuted} /> : null}
        <AssistantButton />
      </View>} />
    {state.view ? <Dashboard owner={owner} view={state.view} show={show} /> :
      <View style={s.screen}><ReadingState state={state} /></View>}
    {sheet && state.view ? <ReadingSheet owner={owner} {...sheet} close={() => setSheet(undefined)} /> : null}
  </Screen>;
}
