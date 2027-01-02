import { useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, Icon, IconButton, ProgressBar, Row, safeBack, Screen, Txt } from '@/components/ui';
import { AssistantButton } from '@/features/ai/assistantSource';
import { Action } from '@/features/growth/controls';
import { useAddShortcut } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { space, useTheme } from '@/theme';

import * as c from './copy';
import { BookAction, CurrentBook } from './CurrentBook';
import { readingBook, type ReadingBookPage, type ReadingSummary, type ReadingView } from './model';
import { Heading, type Panel, ReadingState, s } from './parts';
import { ReadingSheet } from './ReadingSheet';
import { useReading } from './useReading';

type Open = (panel: Panel) => void;

/** The month in one line. It opens the goal, which is also where a month that fell behind is planned anew. */
function MonthRow({ summary, open }: { summary: ReadingSummary; open: Open }) {
  const { goal, finishedBookIds, status, anchor, day } = summary;
  const count = finishedBookIds.length;
  const behind = status === 'behind' && anchor !== day;
  return <View>
    <Row icon="target" label={c.monthGoal} detail={c.quota(count, goal.targetBooks)} onPress={() => open({ kind: 'goal' })} />
    {behind || status === 'complete' ? <Txt variant="small" tone={behind ? 'accent' : 'muted'} style={{ paddingBottom: space.md }}>
      {c.status[status]}</Txt> : null}
  </View>;
}

function BookRow({ page, label, onPress }: { page: ReadingBookPage; label: string; onPress: () => void }) {
  const { title, author, currentPage, totalPages } = readingBook(page);
  return <Pressable style={({ pressed }) => [s.line, s.tight, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={label}
    onPress={onPress}>
    <Txt variant="bodyStrong" numberOfLines={2}>{title}</Txt>
    <Txt variant="small" tone="muted" numberOfLines={1} tabular>
      {totalPages ? c.amount(currentPage, totalPages) : c.unknownPages}{author ? ' · ' + author : ''}
    </Txt>
    {totalPages ? <ProgressBar value={currentPage / totalPages} height={3} /> : null}
  </Pressable>;
}

/** One book at a time. The others are one tap away, and everything about a book is behind its one ⋯. */
function Dashboard({ owner, view, show }: { owner: string; view: ReadingView; show: Open }) {
  const { colors } = useTheme();
  const { summary, recent, active, paused, conflicts, finished } = view;
  const scroll = useRef<ScrollViewInstance>(null);
  const [limit, more] = useState(10);
  const [pausedLimit, morePaused] = useState(10);
  // Chosen here, or just recorded: it stays up although another book may be the last one read.
  const [picked, pick] = useState<string>();
  const book = active.find(page => page.id === picked) ?? recent ?? active[0];
  const others = active.filter(page => page !== book);
  const nextMonth = others.findIndex(page => !summary?.queue.includes(page.id));
  const add = () => show({ kind: 'add' });
  useAddShortcut(add);
  const { title } = book?.edition.head.value ?? {};
  const use = () => pick(book?.id);
  return <ScreenKeyboardAvoid><ScrollView ref={scroll} contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
    {conflicts.length ? <Card style={s.compact}>
      <Row icon="copy" label={c.review} detail={String(conflicts.length)} onPress={() => show({ kind: 'review' })} />
    </Card> : null}
    {book ? <Card style={s.stack}>
      <View style={s.row}>
        <Txt variant="bodyStrong" numberOfLines={2} style={s.flex} accessibilityRole="header">{title}</Txt>
        <IconButton name="more-horizontal" label={c.manageBook(title!)} color={colors.textMuted}
          onPress={() => show({ kind: 'manage', bookId: book.id })} />
      </View>
      <CurrentBook owner={owner} view={view} book={book} onUse={use}>
        <BookAction owner={owner} view={view} book={book} open={show} onUse={use} />
      </CurrentBook>
    </Card> : <Card style={s.stack}>
      <Icon name="book-open" size={26} color={colors.accentText} />
      <Txt variant="heading">{summary?.status === 'complete' ? c.complete : c.firstBook}</Txt>
      {summary?.status !== 'complete' ? <Txt tone="muted">{c.noBooks}</Txt> : null}
      <Button kind={summary?.status === 'complete' ? 'secondary' : 'primary'} label={c.addBook} icon="plus" onPress={add} />
    </Card>}
    {book ? <Card style={s.group}>
      <Heading title={c.nextBooks} action={<Action label={c.addBook} onPress={add} />} />
      {others.slice(0, limit).map((page, i) => <View key={page.id}>
        {i ? <Divider /> : null}
        {summary && nextMonth === i ? <Txt tone="muted" variant="smallStrong" style={{ paddingTop: space.sm }}>{c.later}</Txt> : null}
        <BookRow page={page} label={c.pickBook(page.edition.head.value.title)} onPress={() => {
          pick(page.id);
          scroll.current?.scrollTo({ y: 0, animated: true });
        }} />
      </View>)}
      {others.length > limit ? <Button kind="ghost" label={c.moreBooks} onPress={() => more(n => n + 10)} /> : null}
    </Card> : null}
    {paused.length ? <Card style={s.group}>
      <Heading title={c.paused} />
      {paused.slice(0, pausedLimit).map(page => <BookRow key={page.id} page={page} label={c.manageBook(page.edition.head.value.title)}
        onPress={() => show({ kind: 'manage', bookId: page.id })} />)}
      {paused.length > pausedLimit ? <Button kind="ghost" label={c.moreBooks} onPress={() => morePaused(n => n + 10)} /> : null}
    </Card> : null}
    <Card style={s.compact}>
      {summary ? <MonthRow summary={summary} open={show} />
        : <Row icon="target" label={c.startGoal} onPress={() => show({ kind: 'goal' })} />}
      <Divider />
      <Row label={c.history} icon="clock" detail={c.finished + ' ' + c.bookCount(finished.length)}
        onPress={() => show({ kind: 'history' })} />
    </Card>
  </ScrollView></ScreenKeyboardAvoid>;
}

/** `bookId`: opened by a search result, with that book's sheet up. */
export function ReadingScreen({ owner, bookId }: { owner: string; bookId?: string }) {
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
      right={<AssistantButton />} />
    {state.view ? <Dashboard owner={owner} view={state.view} show={show} /> :
      <View style={s.screen}><ReadingState state={state} /></View>}
    {sheet && state.view ? <ReadingSheet owner={owner} {...sheet} close={() => setSheet(undefined)} /> : null}
  </Screen>;
}
