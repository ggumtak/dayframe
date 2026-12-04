import * as Clipboard from 'expo-clipboard';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Chip, Icon, IconButton, SectionCard, Sheet, Txt } from '@/components/ui';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import {
  type Insight, INSIGHT_KIND_LABEL, type InsightKind, MAX_INSIGHT_CHARS, searchInsights, shouldShowInsightSearch, sortInsights,
} from './model';
import { addInsight, insights, removeInsight, restoreInsight, updateInsight } from './store';

const KINDS: InsightKind[] = ['insight', 'resolve'];

function dateLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return (sameYear ? '' : `${date.getFullYear()}년 `) + `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

function InsightRow({ item, isLast, onPress }: { item: Insight; isLast: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${INSIGHT_KIND_LABEL[item.kind]}: ${item.text}`}
      onPress={onPress}
      style={({ pressed }) => [styles.item, {
        borderBottomColor: colors.border,
        borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
        backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
      }]}>
      <View style={styles.itemHead}>
        {item.pinned ? <Icon name="bookmark" size={13} color={colors.accentText} /> : null}
        <Txt variant="caption" tone={item.kind === 'resolve' ? 'accent' : 'muted'} style={{ fontWeight: '700' }}>
          {INSIGHT_KIND_LABEL[item.kind]}
        </Txt>
        <Txt variant="caption" tone="faint" tabular>{dateLabel(item.createdAt)}</Txt>
      </View>
      <Txt variant="body" numberOfLines={4}>{item.text}</Txt>
    </Pressable>
  );
}

/**
 * 일기 > 깨달음: a quick box for a realisation or a resolution worth keeping for years, and the list of them,
 * pinned ones grouped at the top. Tap an entry to view full text, edit, pin, copy or delete it.
 */
export function InsightView({ scrollRef }: { scrollRef: RefObject<ScrollViewInstance | null> }) {
  const { colors } = useTheme();
  const all = insights.useValue();
  const [kind, setKind] = useState<InsightKind>('insight');
  const draftRef = useRef('');
  const [canSave, setCanSave] = useState(false);
  const composer = useWritingInput('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<InsightKind | null>(null);
  const [open, setOpen] = useState<Insight | null>(null);

  const shown = useMemo(
    () => sortInsights(searchInsights(all, query)).filter((item) => !filter || item.kind === filter),
    [all, query, filter],
  );
  const pinned = useMemo(() => shown.filter((item) => item.pinned), [shown]);
  const regular = useMemo(() => shown.filter((item) => !item.pinned), [shown]);
  const showSearch = shouldShowInsightSearch(all.length, query);

  const save = () => {
    const item = addInsight(kind, draftRef.current);
    if (!item) return;
    haptic.success();
    draftRef.current = '';
    composer.replaceText('');
    setCanSave(false);
    showToast(`${INSIGHT_KIND_LABEL[kind]}을 남겼어요.`);
  };

  return (
    // Same keyboard handling as 생각일기 and 실수노트: the page shrinks above the keyboard so a long draft stays in view.
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={{ gap: space.sm }}>
          <View style={styles.row}>
            {KINDS.map((value) => (
              <Chip key={value} label={INSIGHT_KIND_LABEL[value]} selected={kind === value} onPress={() => setKind(value)} />
            ))}
          </View>
          <TextInput
            {...composer.inputProps}
            onChangeText={(next) => {
              draftRef.current = next;
              composer.typedText(next);
              setCanSave(Boolean(next.trim()));
            }}
            multiline scrollEnabled={false} textAlignVertical="top" maxLength={MAX_INSIGHT_CHARS}
            placeholder={kind === 'insight' ? '오래 남겨 두고 싶은 깨달음' : '앞으로 지킬 다짐'} placeholderTextColor={colors.textFaint}
            accessibilityLabel={kind === 'insight' ? '깨달음 입력' : '다짐 입력'}
            style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
          <View style={styles.actions}>
            <Button label="남기기" kind="primary" disabled={!canSave} onPress={save} style={styles.compact} />
          </View>
        </View>

        {all.length || showSearch ? (
          <View style={{ gap: space.sm }}>
            {all.length ? (
              <View style={styles.row}>
                <Chip label={`전체 ${all.length}`} selected={!filter} onPress={() => setFilter(null)} />
                {KINDS.map((value) => (
                  <Chip key={value} label={INSIGHT_KIND_LABEL[value]} selected={filter === value} onPress={() => setFilter(filter === value ? null : value)} />
                ))}
              </View>
            ) : null}
            {showSearch ? (
              <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted }]}>
                <Icon name="search" size={16} color={colors.textFaint} />
                <TextInput
                  value={query} onChangeText={setQuery} placeholder="찾기" placeholderTextColor={colors.textFaint}
                  accessibilityLabel="깨달음 찾기" autoCorrect={false} returnKeyType="search"
                  style={[styles.searchInput, { color: colors.text }]} />
                {query ? (
                  <IconButton
                    name="x" label="검색어 지우기" size={16} color={colors.textFaint}
                    onPress={() => setQuery('')} style={styles.clearBtn} />
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={{ gap: space.md }}>
          {pinned.length > 0 ? (
            <SectionCard flush title="고정됨" count={pinned.length}>
              {pinned.map((item, index) => (
                <InsightRow
                  key={item.id}
                  item={item}
                  isLast={index === pinned.length - 1}
                  onPress={() => { haptic.tap(); setOpen(item); }}
                />
              ))}
            </SectionCard>
          ) : null}
          {regular.length > 0 ? (
            <SectionCard flush title={pinned.length > 0 ? '기록' : undefined} count={pinned.length > 0 ? regular.length : undefined}>
              {regular.map((item, index) => (
                <InsightRow
                  key={item.id}
                  item={item}
                  isLast={index === regular.length - 1}
                  onPress={() => { haptic.tap(); setOpen(item); }}
                />
              ))}
            </SectionCard>
          ) : null}
          {!all.length ? (
            <Txt variant="small" tone="muted" style={{ paddingVertical: space.lg }}>
              깨달음·다짐 없음
            </Txt>
          ) : !shown.length ? (
            <Txt variant="small" tone="muted" style={{ paddingVertical: space.lg }}>찾는 기록이 없어요.</Txt>
          ) : null}
        </View>

        <InsightSheet item={open} onClose={() => setOpen(null)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function InsightSheet({ item, onClose }: { item: Insight | null; onClose: () => void }) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const draftRef = useRef(item?.text ?? '');
  const currentKey = `${item?.id ?? ''}:${item?.text ?? ''}`;
  const [trackedKey, setTrackedKey] = useState(currentKey);
  const [canSave, setCanSave] = useState(() => Boolean(item?.text.trim()));
  if (trackedKey !== currentKey) {
    setTrackedKey(currentKey);
    setCanSave(Boolean(item?.text.trim()));
  }
  const editor = useWritingInput(item?.text ?? '');
  const replaceText = editor.replaceText;

  useEffect(() => {
    const next = item?.text ?? '';
    draftRef.current = next;
    replaceText(next);
  }, [item?.id, item?.text, replaceText]);

  const pendingTextPatch = (): Partial<Pick<Insight, 'text'>> => {
    if (!item) return {};
    const trimmed = draftRef.current.trim();
    return trimmed && trimmed !== item.text ? { text: trimmed } : {};
  };

  const handleSave = () => {
    if (item) {
      const patch = pendingTextPatch();
      if (patch.text) updateInsight(item.id, patch);
    }
    onClose();
  };

  return (
    <Sheet visible={!!item} onClose={onClose} title={item ? INSIGHT_KIND_LABEL[item.kind] : ''}>
      {item ? (
        <>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: Math.min(420, Math.round(windowHeight * 0.48)) }}
            contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>
            <TextInput
              {...editor.inputProps}
              onChangeText={(next) => {
                draftRef.current = next;
                editor.typedText(next);
                setCanSave(Boolean(next.trim()));
              }}
              multiline scrollEnabled={false} textAlignVertical="top" maxLength={MAX_INSIGHT_CHARS}
              accessibilityLabel="내용 고치기"
              style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
            <View style={styles.row}>
              <Chip
                icon="bookmark" label={item.pinned ? '고정 해제' : '맨 위에 고정'} selected={!!item.pinned}
                onPress={() => {
                  updateInsight(item.id, { ...pendingTextPatch(), pinned: !item.pinned });
                  onClose();
                }} />
              <Chip
                label={item.kind === 'insight' ? '다짐으로 바꾸기' : '깨달음으로 바꾸기'}
                onPress={() => {
                  updateInsight(item.id, { ...pendingTextPatch(), kind: item.kind === 'insight' ? 'resolve' : 'insight' });
                  onClose();
                }} />
              <Chip
                icon="copy" label="복사"
                onPress={() => {
                  const textToCopy = draftRef.current.trim() || item.text;
                  void Clipboard.setStringAsync(textToCopy).then(() => showToast('복사했어요.')).catch(() => showToast('복사하지 못했어요.'));
                }} />
              <Chip
                icon="trash-2" label="삭제" tone="danger"
                onPress={() => {
                  const removed = removeInsight(item.id);
                  onClose();
                  if (removed) showToast('삭제했어요.', { actionLabel: '실행 취소', onAction: () => restoreInsight(removed) });
                }} />
            </View>
          </ScrollView>
          <View style={styles.sheetActions}>
            <Button label="취소" kind="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button label="저장" kind="primary" disabled={!canSave} onPress={handleSave} style={{ flex: 2 }} />
          </View>
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: space.xxl * 3, gap: space.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    ...(type.body as object), fontFamily, fontSize: 15, lineHeight: 22, minHeight: 96,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 40,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
  },
  searchInput: { flex: 1, fontFamily, fontSize: 15, paddingVertical: 8 },
  clearBtn: { width: 28, height: 28, borderRadius: 14 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
  compact: { minHeight: 40, paddingHorizontal: space.lg },
  item: { paddingVertical: space.md, paddingHorizontal: space.lg, gap: 6 },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sheetActions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
