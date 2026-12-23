import * as Clipboard from 'expo-clipboard';
import { useNavigation, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, TextInput, type TextInputInstance, View } from 'react-native';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, EmptyState, Header, Icon, IconButton, Loading, Row, safeBack, Screen, Sheet, Txt } from '@/components/ui';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { onRecordFlush, syncSoon } from '@/features/sync/storage';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { cleanNoteText, isNoteId, NOTE_LIMITS, type NoteBookLink, noteKey, type NotePage, removeNote, restoreNote } from '../../../../../packages/shared/notes';
import { BookPicker } from './BookPicker';
import * as c from './copy';
import { CopiesSheet } from './CopiesSheet';
import { notePage } from './state';
import { noteStore, showRemoved, useNotes } from './useNotes';
import { type NoteWriter, noteWriter, releaseWriter } from './writer';

const back = <IconButton name="arrow-left" label={c.back} onPress={safeBack} />;

export function NoteScreen({ owner, id, fresh, link }: { owner: string; id: string; fresh: boolean; link: NoteBookLink | null }) {
  const notes = useNotes(owner);
  const page = notes.book && notePage(notes.book, id);
  // Once open, a note stays open: its text may be all there is of it.
  const [opened, open] = useState(false);
  const readable = isNoteId(id) && !notes.unreadable?.has(noteKey(id)) && (page ? !page.purged : fresh);
  if (notes.book && readable && !opened) open(true);
  if (opened) return <Editor owner={owner} id={id} page={page} link={link} />;
  return (
    <Screen>
      <Header title={c.title} left={back} />
      {notes.book ? <EmptyState title={c.missing} />
        : notes.failed ? <EmptyState title={c.loadError} action={<Button kind="secondary" label={c.retry} onPress={notes.retry} />} /> : <Loading />}
    </Screen>
  );
}

function useWriter(owner: string, id: string, page: NotePage | undefined, link: NoteBookLink | null): NoteWriter {
  const [writer] = useState(() => noteWriter(owner, noteStore(owner), id, page, link));
  useEffect(() => {
    writer.enter();
    const stop = onRecordFlush(() => { void writer.flush(); });
    const app = AppState.addEventListener('change', () => { void writer.flush(); });
    return () => {
      writer.leave();
      app.remove();
      stop();
      void releaseWriter(owner, writer).then(saved => {
        if (!saved) showToast(c.saveFailed, { tone: 'error' });
        // Only reading a note sends nothing.
        else if (writer.wrote) syncSoon();
      });
    };
  }, [owner, writer]);
  useEffect(() => { writer.receive(page); }, [page, writer]);
  return writer;
}

function Editor({ owner, id, page, link }: { owner: string; id: string; page?: NotePage; link: NoteBookLink | null }) {
  const { colors } = useTheme();
  const writer = useWriter(owner, id, page, link);
  const view = useSyncExternalStore(writer.subscribe, writer.snapshot, writer.snapshot);
  const [first] = useState(() => writer.draft);
  const title = useWritingInput(first.title), text = useWritingInput(first.text);
  const shown = useRef({ title: first.title, text: first.text });
  const body = useRef<TextInputInstance>(null);
  const [sheet, setSheet] = useState<'menu' | 'book' | 'copies' | 'leave' | null>(null);

  // Only a field whose text really changed elsewhere is replaced, so the keyboard is never interrupted for nothing.
  const { replaceText: replaceTitle } = title, { replaceText: replaceBody } = text;
  useLayoutEffect(() => {
    for (const [name, replace] of [['title', replaceTitle], ['text', replaceBody]] as const) {
      if (cleanNoteText(shown.current[name]) === writer.draft[name]) continue;
      shown.current[name] = writer.draft[name];
      replace(writer.draft[name]);
    }
  }, [view.epoch, writer, replaceTitle, replaceBody]);

  const write = (name: 'title' | 'text', value: string) => {
    if (name === 'text' && value.length >= NOTE_LIMITS.text && shown.current.text.length < NOTE_LIMITS.text) showToast(c.full, { tone: 'error' });
    shown.current[name] = value;
    (name === 'title' ? title : text).typedText(value);
    writer.change({ [name]: value });
  };

  // Leaving with text the disk refused asks first. Everything else is saved by leaving.
  const navigation = useNavigation();
  const [leaving, setLeaving] = useState(false);
  usePreventRemove(view.failed && !leaving, () => setSheet('leave'));
  useEffect(() => { if (leaving && navigation.isFocused()) safeBack(); }, [leaving, navigation]);
  const leave = async () => {
    if (await writer.flush()) safeBack();
    else setSheet('leave');
  };
  const saveAgain = async () => {
    if (await writer.flush()) setSheet(null);
    else showToast(c.saveFailed, { tone: 'error' });
  };
  const copyAll = () => {
    setSheet(null);
    void Clipboard.setStringAsync([writer.draft.title.trim(), writer.draft.text].filter(Boolean).join('\n\n'))
      .then(() => showToast(c.copied, { why: 'unseen' }), () => showToast(c.copyFailed, { tone: 'error' }));
  };
  const remove = async () => {
    setSheet(null);
    try {
      await writer.act(removeNote);
      haptic.medium();
      safeBack();
      showRemoved(owner, id);
    } catch { showToast(c.actionFailed, { tone: 'error' }); }
  };
  const linkTo = useCallback((book: NoteBookLink | null) => {
    setSheet(null);
    writer.change({ book });
  }, [writer]);

  return (
    <Screen>
      <View style={styles.bar}>
        <IconButton name="arrow-left" label={c.back} onPress={() => { void leave(); }} />
        <TextInput {...title.inputProps} multiline scrollEnabled={false} onChangeText={value => write('title', value)}
          onFocus={() => writer.focus('title')} onBlur={() => { void writer.blur('title'); }}
          maxLength={NOTE_LIMITS.title} placeholder={c.titleHint} placeholderTextColor={colors.textFaint} accessibilityLabel={c.titleLabel}
          returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => body.current?.focus()}
          selectionColor={colors.accent} style={[styles.title, { color: colors.text }]} />
        <IconButton name="more-horizontal" label={c.menu} color={colors.textMuted} onPress={() => setSheet('menu')} />
      </View>
      <ScreenKeyboardAvoid>
        <View style={styles.page}>
          {view.failed ? (
            <View style={styles.notice}>
              <Txt variant="small" tone="danger" accessibilityRole="alert">{c.saveFailed}</Txt>
              <Button kind="secondary" label={c.saveAgain} onPress={() => { void saveAgain(); }} />
            </View>
          ) : null}
          {view.removed ? (
            <View style={styles.notice}>
              <Txt variant="small" tone="muted" accessibilityRole="alert">{c.removedHere}</Txt>
              <Button kind="secondary" label={c.restore} onPress={() => {
                void writer.act(restoreNote).catch(() => showToast(c.actionFailed, { tone: 'error' }));
              }} />
            </View>
          ) : null}
          {view.copies.length ? (
            <Pressable accessibilityRole="button" onPress={() => setSheet('copies')}
              style={({ pressed }) => [styles.others, { backgroundColor: colors.accentSoft }, pressed && { opacity: 0.6 }]}>
              <Icon name="smartphone" size={16} color={colors.accentText} />
              <Txt variant="smallStrong" tone="accent" style={styles.grow}>{c.others(view.copies.length)}</Txt>
              <Icon name="chevron-right" size={18} color={colors.accentText} />
            </Pressable>
          ) : null}
          {view.book ? (
            <Pressable accessibilityRole="button" accessibilityLabel={c.linkedBook(view.book.title) + ', ' + c.changeBook} onPress={() => setSheet('book')}
              style={({ pressed }) => [styles.book, pressed && { opacity: 0.6 }]}>
              <Icon name="bookmark" size={15} color={colors.textMuted} />
              <Txt variant="small" tone="muted" numberOfLines={2} style={{ flexShrink: 1 }}>{c.linkedBook(view.book.title)}</Txt>
              <Icon name="chevron-right" size={15} color={colors.textFaint} />
            </Pressable>
          ) : null}
          <TextInput ref={body} {...text.inputProps} multiline autoFocus={!first.text && !view.removed} onChangeText={value => write('text', value)}
            onFocus={() => writer.focus('text')} onBlur={() => { void writer.blur('text'); }} maxLength={NOTE_LIMITS.text} textAlignVertical="top" placeholder={link ? c.reviewHint : c.textHint}
            placeholderTextColor={colors.textFaint} accessibilityLabel={c.textLabel} selectionColor={colors.accent}
            style={[styles.text, { color: colors.text }]} />
        </View>
      </ScreenKeyboardAvoid>

      <Sheet visible={sheet === 'menu'} onClose={() => setSheet(null)} title={c.menu}>
        <Row icon="bookmark" label={view.book ? c.changeBook : c.linkBook} onPress={() => setSheet('book')} />
        <Row icon="copy" label={c.copyText} onPress={copyAll} />
        {view.stored && !view.removed ? <Row icon="trash-2" tone="danger" label={c.remove} onPress={() => { void remove(); }} /> : null}
      </Sheet>
      <Sheet visible={sheet === 'book'} onClose={() => setSheet(null)} title={c.linkBook}>
        <BookPicker owner={owner} link={view.book} onPick={linkTo} />
      </Sheet>
      <CopiesSheet visible={sheet === 'copies' && !!view.copies.length} writer={writer} copies={view.copies} onClose={() => setSheet(null)} />
      <Sheet visible={sheet === 'leave'} onClose={() => setSheet(null)} title={c.leaveTitle}>
        <View style={styles.sheet}>
          <Txt variant="small" tone="muted">{c.saveFailed}</Txt>
          <Button label={c.saveAgain} onPress={() => { void saveAgain(); }} />
          <Button kind="secondary" icon="copy" label={c.copyText} onPress={copyAll} />
          <Button kind="danger" label={c.leaveAnyway} onPress={() => {
            setSheet(null);
            writer.discard();
            setLeaving(true);
          }} />
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: space.lg, gap: space.xs },
  notice: { gap: space.sm, paddingVertical: space.sm },
  // The note's title is written in the bar itself. A long one makes the bar taller and leaves the buttons in place.
  bar: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, paddingLeft: space.xs, paddingRight: space.sm, paddingVertical: 6 },
  title: { ...type.appBar, lineHeight: undefined, flex: 1, minWidth: 0, minHeight: 40, paddingVertical: 6, paddingHorizontal: 0, textAlignVertical: 'center' },
  book: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  text: { ...type.body, lineHeight: 26, flex: 1, minHeight: 120, paddingTop: space.sm, paddingBottom: space.lg, paddingHorizontal: 0 },
  sheet: { gap: space.sm },
  others: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  grow: { flex: 1, minWidth: 0 },
});
