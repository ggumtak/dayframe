import { router } from 'expo-router';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard, Platform, Pressable, type ScrollViewInstance, type TextInputInstance, type ViewInstance, StyleSheet, TextInput, View,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Checkbox } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { SortableList, SortScrollContext, useSortableRow, useSortScroll } from '@/components/SortableList';
import { Button, Header, Icon, IconButton, type IconName, Loading, Screen, Txt } from '@/components/ui';
import { useKeyHandler } from '@/features/keyboard/manager';
import { useAddShortcut } from '@/features/keyboard/useAddShortcut';
import { matchesCombo } from '@/features/keyboard/normalize';
import { SYNC_OFFLINE, SYNC_RETRY, useRecordSyncStatus } from '@/features/sync/useRecordSync';
import { onBack } from '@/lib/back';
import { uuid } from '@/lib/ids';
import { useUnsaved } from '@/lib/useUnsaved';
import { radius, space, type, useTheme } from '@/theme';

import { bucketFor, type BucketWish, StaleWishError } from './bucket';
import { reorderWish } from './reorder';

/** Standalone frame for the drag and transfer self-checks. */
export function BucketList({ owner }: { owner: string }) {
  const insets = useSafeAreaInsets();
  return (
    <Screen style={{ paddingBottom: insets.bottom }}>
      <Header title="버킷리스트" />
      <BucketListBody owner={owner} />
    </Screen>
  );
}

export function BucketListBody({ owner, scrollRef, focused = true, wishId, at }: {
  owner: string; scrollRef?: RefObject<ScrollViewInstance | null>; focused?: boolean; wishId?: string; at?: string;
}) {
  const { colors } = useTheme();
  const { ref, metrics, context, scrollEnabled, onScroll, onScrollBeginDrag, onLayout, onContentSizeChange, resetScroll } = useSortScroll(scrollRef);
  const store = useMemo(() => bucketFor(owner), [owner]);
  const syncStatus = useRecordSyncStatus();
  const [rows, setRows] = useState<BucketWish[]>();
  // The new wish keeps its text while another one is edited.
  const [draft, setDraft] = useState('');
  useUnsaved(!!draft.trim());
  const [edited, setEdited] = useState('');
  const [editing, setEditing] = useState<BucketWish>();
  const [deleting, setDeleting] = useState<BucketWish>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const input = useRef<TextInputInstance>(null);
  const draftVersion = useRef(0);

  useEffect(() => {
    let active = true;
    const refresh = () => store.snapshot().then(
      items => { if (active) setRows(items); },
      () => { if (active) setError('버킷리스트를 열 수 없어요.'); },
    );
    const stop = store.subscribe(refresh);
    void refresh();
    return () => { active = false; stop(); };
  }, [store, retry]);

  const linked = useRef<ViewInstance>(null);
  const jumped = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focused || !wishId || !at || jumped.current === at || !rows?.some(row => row.id === wishId)) return;
    const frame = requestAnimationFrame(() => {
      const list = ref.current;
      const item = linked.current;
      if (!list || !item) return;
      list.measureInWindow((_x, top) => item.measureInWindow((_left, y) => {
        if (item !== linked.current || list !== ref.current) return;
        jumped.current = at;
        list.scrollTo({ y: Math.max(0, metrics.current.y + y - top - space.md), animated: false });
      }));
    });
    return () => cancelAnimationFrame(frame);
  }, [ref, metrics, focused, rows, wishId, at]);

  const text = editing ? edited : draft;

  const cancelEdit = useCallback(() => {
    setEditing(undefined);
    Keyboard.dismiss();
  }, []);

  const canCancel = focused && !!editing && !deleting;
  useKeyHandler(event => {
    if (event.modal || !matchesCombo(event, 'escape')) return false;
    if (!event.repeat) cancelEdit();
    return true;
  }, { enabled: canCancel });
  useEffect(() => {
    if (!canCancel) return;
    return onBack(() => {
      cancelEdit();
      return true;
    });
  }, [canCancel, cancelEdit]);

  const failed = useCallback((reason: unknown) => {
    setError(reason instanceof StaleWishError ? '다른 기기에서 수정됐어요. 최신 내용을 확인해 주세요.'
      : '저장하지 못했어요. 기기 저장 공간을 확인해 주세요.');
  }, []);

  function confirmDelete() {
    if (!deleting) return;
    setError('');
    void store.remove(deleting.id, deleting).then(() => {
      if (editing?.id === deleting.id) cancelEdit();
    }, failed);
  }

  async function save() {
    if (!text.trim() || saving.current) return;
    const submitted = draftVersion.current;
    saving.current = true;
    setError('');
    try {
      await (editing ? store.rename(editing.id, text, editing) : store.add(uuid(), text));
      if (!editing) resetScroll();
      // A slow disk write must not clear newer input.
      if (submitted !== draftVersion.current) return;
      if (!editing) setDraft('');
      cancelEdit();
    } catch (error) {
      failed(error);
    } finally {
      saving.current = false;
    }
  }

  // With nothing to save yet, the key puts the cursor where the text goes.
  useAddShortcut(!rows || editing ? undefined : text.trim() ? save : () => input.current?.focus(), { typing: 'any' });

  const note = editing?.alternatives?.length ? '저장하면 지금 수정 중인 제목만 남아요.'
    : owner.startsWith('self-check-') ? '이 기기에만 저장'
      : syncStatus === SYNC_OFFLINE || syncStatus === SYNC_RETRY ? syncStatus : '';
  const completed = rows?.filter(row => row.done).length ?? 0;
  const editingId = editing?.id;
  // Kept between keystrokes: drawing hundreds of rows for every letter makes typing lag.
  const list = useMemo(() => rows?.length ? (
    <SortableList items={rows} keyOf={item => item.id}
      onReorder={(next, moved) => {
        const target = rows[next.indexOf(moved)];
        setError('');
        void reorderWish(owner, moved.id, target.id).catch(failed);
      }}
      renderItem={item => (
        <WishRow item={item} linked={item.id === wishId ? linked : undefined} editing={editingId === item.id}
          onEdit={title => {
            if (saving.current) return;
            setEditing(item);
            setEdited(title);
            setError('');
          }}
          onToggle={() => { setError(''); void store.toggle(item.id).catch(failed); }}
          onDelete={() => { Keyboard.dismiss(); setDeleting(item); }} />
      )} />
  ) : null, [rows, owner, store, wishId, editingId, failed]);
  return (
    <>
      <ScreenKeyboardAvoid style={styles.page}>
        {error ? <Txt tone="danger" accessibilityRole="alert">{error}</Txt> : null}
        {!rows ? error ? (
          <Button label="다시 시도" onPress={() => { setError(''); setRetry(n => n + 1); }} />
        ) : <Loading /> : (
          <>
            <View style={[styles.inputBar, { backgroundColor: colors.surface, borderColor: editing ? colors.accent : colors.border }]}>
              <TextInput ref={input}
                key={editing?.id ?? 'new'} autoFocus={!!editing} selectTextOnFocus={!!editing}
                accessibilityLabel={editing ? '버킷리스트 수정' : '버킷리스트 입력'}
                value={text} placeholder="버킷리스트 입력"
                onChangeText={value => { draftVersion.current++; (editing ? setEdited : setDraft)(value); }}
                placeholderTextColor={colors.textMuted} maxLength={300}
                style={[type.body, styles.field, { color: colors.text }]}
                onSubmitEditing={save} returnKeyType="done" />
              {editing ? <IconButton name="x" label="수정 취소" onPress={cancelEdit} /> : null}
              <Button label={editing ? '저장' : '추가'} disabled={!text.trim()} onPress={save} style={styles.add} />
            </View>
            {note ? <View style={styles.note}>
              <Icon name={editing?.alternatives?.length ? 'info' : 'cloud'} size={15} color={colors.textMuted} />
              <Txt variant="small" tone="muted" style={styles.flex}>{note}</Txt>
            </View> : null}
            {rows.length > 0 && (
              <View style={styles.summary}>
                <Txt variant="smallStrong" tone="muted">버킷리스트 {rows.length}개</Txt>
                <Txt variant="smallStrong" tone="accent" tabular>{completed}개 완료</Txt>
              </View>
            )}
            <SortScrollContext.Provider value={context}>
              <ScrollView ref={ref} style={styles.flex} keyboardShouldPersistTaps="handled"
                scrollEnabled={scrollEnabled} onScroll={onScroll} onScrollBeginDrag={onScrollBeginDrag}
                onLayout={onLayout} onContentSizeChange={onContentSizeChange} scrollEventThrottle={16}
                contentContainerStyle={styles.list}>
                {list ?? (
                  <View style={styles.empty}>
                    <View style={[styles.star, { backgroundColor: colors.accentSoft }]}>
                      <Icon name="star" size={26} color={colors.accentText} />
                    </View>
                    <Txt variant="bodyStrong" style={styles.center}>첫 번째 버킷리스트를 적어 보세요.</Txt>
                  </View>
                )}
              </ScrollView>
            </SortScrollContext.Provider>
          </>
        )}
      </ScreenKeyboardAvoid>
      <ConfirmSheet visible={!!deleting} title="이 버킷리스트를 삭제할까요?"
        message={`‘${deleting?.title}’ 항목을 같은 계정의 모든 기기에서 삭제해요. 삭제하면 되돌릴 수 없어요.`}
        onClose={() => setDeleting(undefined)} onConfirm={confirmDelete} />
    </>
  );
}

function WishRow({ item, editing, onToggle, onEdit, onDelete, linked }: {
  linked?: RefObject<ViewInstance | null>;
  item: BucketWish; editing: boolean; onToggle: () => void; onEdit: (title: string) => void; onDelete: () => void;
}) {
  const { colors } = useTheme();
  const { pressBlocked } = useSortableRow();
  return (
    <View ref={linked} collapsable={!linked} style={[styles.row, { backgroundColor: editing ? colors.accentSoft : colors.surface }]}>
      <Checkbox checked={item.done} size={22} label={item.title + (item.done ? ' 완료 해제' : ' 완료')}
        canPress={() => !pressBlocked()} onPress={onToggle} />
      <View style={styles.flex}>
        <Pressable accessibilityRole="button" accessibilityLabel={item.title + ' 제목 수정'}
          onPress={() => { if (!pressBlocked()) onEdit(item.title); }}
          style={({ pressed }) => [styles.title, pressed && styles.pressed]}>
          <Txt textBreakStrategy="balanced" lineBreakStrategyIOS="hangul-word"
            style={[styles.wish, item.done && styles.done]} tone={item.done ? 'muted' : 'default'}>{item.title}</Txt>
        </Pressable>
        {item.alternatives?.map(title => (
          <Pressable key={title} accessibilityRole="button" onPress={() => { if (!pressBlocked()) onEdit(title); }}
            style={styles.alternative}>
            <Txt variant="small" tone="accent">다른 기기 기록으로 수정</Txt>
            <Txt variant="small">{title}</Txt>
          </Pressable>
        ))}
        <View style={styles.actions}>
          <WishAction icon="edit-2" label="수정" wish={item.title} color={colors.textMuted}
            onPress={() => { if (!pressBlocked()) onEdit(item.title); }} />
          <WishAction icon="trending-up" label="성장에서 연습하기" wish={item.title} color={linked ? colors.accentText : colors.textMuted}
            onPress={() => {
              if (!pressBlocked()) router.navigate({ pathname: '/growth', params: { wish: item.id, at: String(Date.now()) } });
            }} />
        </View>
      </View>
      <IconButton name="trash-2" size={18} color={colors.textMuted} label={item.title + ' 삭제'}
        onPress={() => { if (!pressBlocked()) onDelete(); }} />
    </View>
  );
}

function WishAction({ icon, label, wish, color, onPress }: { icon: IconName; label: string; wish: string; color: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={wish + ' ' + label} onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Icon name={icon} size={14} color={color} />
      <Txt variant="smallStrong" style={{ color }}>{label}</Txt>
    </Pressable>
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
  list: { paddingBottom: space.xl },
  row: { marginBottom: space.sm, flexDirection: 'row', alignItems: 'center', paddingLeft: space.md, paddingRight: space.xs, gap: space.sm, borderRadius: radius.card },
  alternative: { paddingBottom: space.md, minHeight: 44 },
  title: { flexDirection: 'row', alignItems: 'center', paddingTop: space.md, minHeight: 44 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44 },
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
