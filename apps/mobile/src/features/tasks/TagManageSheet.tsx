import { isHiddenTag } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { ConfirmBody } from '@/components/ConfirmSheet';
import { Button, Icon, Row, Sheet, Txt } from '@/components/ui';
import { useTagActions, useTags } from '@/data/tasks';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { sayDone } from '@/lib/say';
import type { Tag } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

type Stage = { kind: 'list' } | { kind: 'actions'; tag: Tag } | { kind: 'rename'; tag: Tag } | { kind: 'confirm'; tag: Tag };

const normalizeTagDraft = (raw: string) => raw.trim().replace(/^@+/, '').trim();

/**
 * 태그 관리, shared by the drawer, 검색 and (Phase 5) 목록's ⋯ menu: every tag, then for one tag 이름 변경 or 태그 삭제.
 * Deleting a tag takes it off every task and cannot be undone, so it asks first (UX law 5). Pass `tag` to open straight
 * on that tag's actions.
 */
export function TagManageSheet({ visible, onClose, tag }: { visible: boolean; onClose: () => void; tag?: Tag | null }) {
  const { colors } = useTheme();
  const { data: tags } = useTags();
  const actions = useTagActions();
  const start: Stage = tag ? { kind: 'actions', tag } : { kind: 'list' };
  const [stage, setStage] = useState<Stage>(start);
  const [draft, setDraft] = useState('');
  // Each opening starts on the list (or the given tag), not where the last one ended.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setStage(start);
  }

  const sorted = [...(tags ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const normalizedDraft = normalizeTagDraft(draft);

  const stepBack = () => {
    if (stage.kind === 'rename' || stage.kind === 'confirm') {
      setStage({ kind: 'actions', tag: stage.tag });
      return;
    }
    if (stage.kind === 'actions' && !tag) {
      setStage({ kind: 'list' });
      return;
    }
    onClose();
  };

  const finish = () => (tag ? onClose() : setStage({ kind: 'list' }));

  const saveRename = (target: Tag) => {
    const name = normalizeTagDraft(draft);
    if (isHiddenTag(name)) return showToast(kindCopy.reserved, { why: 'blocked' });
    if (!name) return;
    if (name === target.name) {
      stepBack();
      return;
    }
    if ((tags ?? []).some((item) => item.id !== target.id && item.name.toLowerCase() === name.toLowerCase())) {
      showToast('같은 이름의 태그가 이미 있어요.', { tone: 'error' });
      return;
    }
    haptic.success();
    actions.rename(target.id, name);
    sayDone(`태그 이름을 @${name}${josa(name, '으로/로')} 바꿨어요.`);
    finish();
  };

  const remove = (target: Tag) => {
    haptic.warning();
    actions.remove(target.id);
    sayDone(`@${target.name} 태그를 삭제했어요.`);
    finish();
  };

  const title = stage.kind === 'list' ? '태그 관리'
    : stage.kind === 'rename' ? '태그 이름'
      : stage.kind === 'confirm' ? `@${stage.tag.name} 태그를 삭제할까요?` : '@' + stage.tag.name;

  return (
    <Sheet visible={visible} onClose={stepBack} title={stage.kind === 'confirm' ? undefined : title}>
      {stage.kind === 'list' ? (
        sorted.length ? (
          <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
            {sorted.map((item) => (
              <Row
                key={item.id} icon="tag" label={item.name}
                trailing={<Icon name="chevron-right" size={18} color={colors.textFaint} />}
                onPress={() => {
                  haptic.tap();
                  setStage({ kind: 'actions', tag: item });
                }} />
            ))}
          </ScrollView>
        ) : <Txt variant="small" tone="muted" style={{ paddingBottom: space.md }}>아직 태그가 없어요.</Txt>
      ) : stage.kind === 'actions' ? (
        <>
          <Row
            icon="edit-2" label="이름 바꾸기"
            onPress={() => {
              setDraft(stage.tag.name);
              setStage({ kind: 'rename', tag: stage.tag });
            }} />
          <Row icon="trash-2" label="태그 삭제" tone="danger" onPress={() => setStage({ kind: 'confirm', tag: stage.tag })} />
          {!tag ? <Row icon="arrow-left" label="태그 목록" onPress={stepBack} /> : null}
        </>
      ) : stage.kind === 'rename' ? (
        <View style={{ gap: space.md }}>
          <TextInput
            value={draft} onChangeText={setDraft} autoFocus maxLength={120}
            placeholder="태그 이름" placeholderTextColor={colors.textFaint}
            returnKeyType="done" onSubmitEditing={() => saveRename(stage.tag)} accessibilityLabel="새 태그 이름"
            style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="취소" kind="secondary" onPress={stepBack} style={{ flex: 1 }} />
            <Button label="저장" disabled={!normalizedDraft} onPress={() => saveRename(stage.tag)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <>
          <ConfirmBody title={title} message="할 일에서 이 태그가 빠져요. 삭제하면 되돌릴 수 없어요." />
          <View style={{ gap: space.sm }}>
            <Button label="삭제" kind="danger" onPress={() => remove(stage.tag)} />
            <Button label="취소" kind="secondary" onPress={stepBack} />
          </View>
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
});
