import { type Ref, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { DraftField, type DraftFieldHandle } from '@/features/diary/DraftField';
import { useHasEditDraft } from '@/features/diary/editDrafts';
import { extraDraftKeys } from '@/features/diary/editDraftsModel';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import * as copy from './copy';
import type { InsightExtras } from './model';

const NAMES = ['moment', 'meaning'] as const;
type Texts = Pick<InsightExtras, (typeof NAMES)[number]>;
export interface ExtraFieldsHandle {
  /** What is in the boxes and what it began from. With `typedOnly` a draft put back and not touched is left out. */
  read: (typedOnly?: boolean) => { now: Texts; from: Texts };
  finish: (typedOnly?: boolean) => void;
  close: () => void;
  fill: (texts: Texts) => void;
  clear: () => void;
}

/** The two boxes stay folded until asked for, unless something is written in them. */
export function useExtrasOpen(id: string, written = false): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(written);
  const drafted = useHasEditDraft(extraDraftKeys(id));
  if (!open && (written || drafted)) setOpen(true);
  return [open, setOpen];
}

/** 그때의 나 and 내 말로 푼 뜻: both optional. `id` names their drafts. */
export function ExtraFields({ ref, id, saved, editable, onResumed }: {
  ref?: Ref<ExtraFieldsHandle>; id: string; saved?: Texts; editable?: boolean; onResumed?: (resumed: boolean) => void;
}) {
  const { colors } = useTheme();
  const moment = useRef<DraftFieldHandle>(null), meaning = useRef<DraftFieldHandle>(null);
  useImperativeHandle(ref, () => {
    const fields = (typedOnly = false) => NAMES.flatMap((name) => {
      const field = (name === 'moment' ? moment : meaning).current;
      return field && !(typedOnly && field.waiting()) ? [{ name, field }] : [];
    });
    return {
      read: (typedOnly) => {
        const now: Texts = {}, from: Texts = {};
        for (const { name, field } of fields(typedOnly)) {
          now[name] = field.text();
          from[name] = field.from() ?? '';
        }
        return { now, from };
      },
      finish: (typedOnly) => fields(typedOnly).forEach(({ field }) => field.finish()),
      close: () => fields().forEach(({ field }) => field.close()),
      fill: (texts) => fields().forEach(({ name, field }) => field.fill(texts[name] ?? '')),
      clear: () => fields().forEach(({ field }) => field.clear()),
    };
  }, []);
  return NAMES.map((name) => (
    <View key={name} style={styles.block}>
      <View style={styles.label}>
        <Txt variant="smallStrong" tone="muted">{copy.extraLabel[name]}</Txt>
        <Txt variant="small" tone="faint">{copy.optional}</Txt>
      </View>
      <DraftField ref={name === 'moment' ? moment : meaning} draftKey={`${name}:${id}`} saved={saved?.[name] ?? ''} onResumed={onResumed}
        multiline scrollEnabled={false} textAlignVertical="top" editable={editable} accessibilityLabel={copy.extraLabel[name]}
        placeholder={copy.extraHint[name]} placeholderTextColor={colors.textFaint}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
    </View>
  ));
}

const styles = StyleSheet.create({
  block: { gap: space.xs },
  label: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    ...(type.body as object), fontFamily, fontSize: 15, lineHeight: 22, minHeight: 64,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
});
