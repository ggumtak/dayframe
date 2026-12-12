import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Checkbox } from '@/components/Checkbox';
import { Button, Header, Icon, IconButton, Loading, Screen, Txt } from '@/components/ui';
import { uuid } from '@/lib/ids';
import { radius, space, type, useTheme } from '@/theme';

import { bucketFor, type Wish } from './bucket';

export function BucketList({ owner, onBack }: { owner: string; onBack?: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const store = useMemo(() => bucketFor(owner), [owner]);
  const [rows, setRows] = useState<Wish[]>();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const draftVersion = useRef(0);
  const list = useRef<FlatList<Wish>>(null);

  useEffect(() => {
    let active = true;
    store.read().then(
      items => { if (active) setRows(items); },
      () => { if (active) setError('버킷리스트를 열 수 없어요.'); },
    );
    return () => { active = false; };
  }, [store, retry]);

  function cancelEdit() {
    setEditing(undefined);
    setDraft('');
    Keyboard.dismiss();
  }

  function failed() {
    setError('저장하지 못했어요. 기기 저장 공간을 확인해 주세요.');
  }

  async function save() {
    if (!draft.trim() || saving.current) return;
    const submitted = draftVersion.current;
    saving.current = true;
    setError('');
    try {
      const items = await (editing ? store.rename(editing, draft) : store.add(uuid(), draft));
      setRows(items);
      if (!editing) list.current?.scrollToOffset({ offset: 0, animated: false });
      // A slow disk write must not clear newer input.
      if (submitted === draftVersion.current) cancelEdit();
    } catch {
      failed();
    } finally {
      saving.current = false;
    }
  }

  const completed = rows?.filter(row => row.done).length ?? 0;
  return (
    <Screen>
      <Header title="버킷리스트" left={onBack && <IconButton name="arrow-left" label="목록으로 돌아가기" onPress={onBack} />} />
      <KeyboardAvoidingView behavior="padding" style={[styles.page, { paddingBottom: insets.bottom }]}>
        {error ? <Txt tone="danger" accessibilityRole="alert">{error}</Txt> : null}
        {!rows ? error ? (
          <Button label="다시 시도" onPress={() => { setError(''); setRetry(n => n + 1); }} />
        ) : <Loading /> : (
          <>
            <View style={[styles.inputBar, { backgroundColor: colors.surface, borderColor: editing ? colors.accent : colors.border }]}>
              <TextInput
                key={editing ?? 'new'} autoFocus={!!editing} selectTextOnFocus={!!editing}
                accessibilityLabel={editing ? '버킷리스트 수정' : '버킷리스트 입력'}
                value={draft} placeholder="해보고 싶은 일"
                onChangeText={value => { draftVersion.current++; setDraft(value); }}
                placeholderTextColor={colors.textMuted} maxLength={300}
                style={[type.body, styles.field, { color: colors.text }]}
                onSubmitEditing={save} returnKeyType="done" />
              {editing ? <IconButton name="x" label="수정 취소" onPress={cancelEdit} /> : null}
              <Button label={editing ? '저장' : '추가'} disabled={!draft.trim()} onPress={save} style={styles.add} />
            </View>
            <View style={styles.note}>
              <Icon name="smartphone" size={15} color={colors.textMuted} />
              <Txt variant="small" tone="muted" style={styles.flex}>이 기기에만 저장 · 로그아웃 후에도 유지</Txt>
            </View>
            {rows.length > 0 && (
              <View style={styles.summary}>
                <Txt variant="smallStrong" tone="muted">소망 {rows.length}개</Txt>
                <Txt variant="smallStrong" tone="accent" tabular>{completed}개 완료</Txt>
              </View>
            )}
            <FlatList
              ref={list} data={rows} keyboardShouldPersistTaps="handled" style={styles.flex}
              contentContainerStyle={styles.list}
              ListEmptyComponent={(
                <View style={styles.empty}>
                  <View style={[styles.star, { backgroundColor: colors.accentSoft }]}>
                    <Icon name="star" size={26} color={colors.accentText} />
                  </View>
                  <Txt variant="bodyStrong" style={styles.center}>첫 번째 소망을 적어보세요</Txt>
                </View>
              )}
              renderItem={({ item }) => (
                <View style={[styles.row, { backgroundColor: editing === item.id ? colors.accentSoft : colors.surface }]}>
                  <Checkbox checked={item.done} size={22} label={item.title + (item.done ? ' 완료 해제' : ' 완료')}
                    onPress={() => {
                      setError('');
                      void store.toggle(item.id).then(setRows, failed);
                    }} />
                  <Pressable accessibilityRole="button" accessibilityLabel={item.title + ' 수정'}
                    onPress={() => {
                      if (saving.current) return;
                      setEditing(item.id);
                      setDraft(item.title);
                    }}
                    style={({ pressed }) => [styles.title, pressed && styles.pressed]}>
                    <Txt textBreakStrategy="balanced" lineBreakStrategyIOS="hangul-word"
                      style={[styles.wish, item.done && styles.done]} tone={item.done ? 'muted' : 'default'}>{item.title}</Txt>
                    <Icon name="edit-2" color={colors.textMuted} size={16} />
                  </Pressable>
                </View>
              )} />
          </>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, paddingHorizontal: space.lg, gap: space.md, paddingTop: space.sm },
  inputBar: { flexDirection: 'row', alignItems: 'center', padding: space.xs, borderWidth: 1, borderRadius: radius.card },
  field: { flex: 1, minWidth: 0, minHeight: 46, paddingHorizontal: space.sm },
  add: { paddingHorizontal: space.lg },
  note: { flexDirection: 'row', gap: space.xs, alignItems: 'center' },
  summary: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', paddingTop: space.sm },
  list: { gap: space.sm, paddingBottom: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, gap: space.md, borderRadius: radius.card },
  title: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingRight: space.lg, paddingVertical: space.lg, minHeight: 56 },
  wish: {
    flex: 1,
    ...Platform.select({ web: { wordBreak: 'keep-all', overflowWrap: 'anywhere' } }),
  },
  done: { textDecorationLine: 'line-through' },
  pressed: { opacity: 0.7 },
  empty: { alignItems: 'center', gap: space.md, paddingTop: space.xl },
  center: { textAlign: 'center' },
  star: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
