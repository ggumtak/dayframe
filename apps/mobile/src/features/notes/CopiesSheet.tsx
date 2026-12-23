import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import { dropCopy, joinCopy, type NoteCopy, type NotePage, pickCopy } from '../../../../../packages/shared/notes';
import * as c from './copy';
import type { NoteWriter } from './writer';

const LINES = 12;

/** Writing from another device that was not merged. Every choice keeps the other text until it is deleted by name. */
export function CopiesSheet({ visible, writer, copies, onClose }: {
  visible: boolean; writer: NoteWriter; copies: readonly NoteCopy[]; onClose: () => void;
}) {
  const [open, setOpen] = useState<string>();
  const change = async (next: (page: NotePage, op: string, now: number) => NotePage) => {
    try {
      const page = await writer.act(next);
      if (!page.copies.length) onClose();
    } catch (error) { showToast(error instanceof RangeError ? c.tooLongToJoin : c.actionFailed, { tone: 'error' }); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={c.othersTitle}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.list}>
        <Txt variant="small" tone="muted">{c.othersHint}</Txt>
        {copies.map((copy, index) => {
          const key = copy.op + copy.at + (copy.text === null), all = open === key;
          const long = (copy.text?.length ?? 0) > 300 || (copy.text?.split('\n').length ?? 0) > LINES;
          return (
            <View key={key} style={styles.copy}>
              {index ? <Divider /> : null}
              <Txt variant="metaStrong" tone="muted" tabular>{c.date(copy.at) + (copy.text === null ? ' · ' + c.otherTitleOnly : '')}</Txt>
              {copy.title.trim() ? <Txt variant="bodyStrong">{copy.title}</Txt> : null}
              {copy.text ? <Txt selectable numberOfLines={all ? undefined : LINES}>{copy.text}</Txt> : null}
              {long && !all ? <Button kind="ghost" label={c.showAll} onPress={() => setOpen(key)} /> : null}
              <Button kind="secondary" label={copy.text === null ? c.useOtherTitle : c.useOther} onPress={() => { void change((page, op, now) => pickCopy(page, copy, op, now)); }} />
              {copy.text !== null ? <Button kind="secondary" label={c.joinOther} onPress={() => {
                void change((page, op, now) => {
                  const joined = joinCopy(page, copy, op, now);
                  if (!joined) throw new RangeError('Too long');
                  return joined;
                });
              }} /> : null}
              <Button kind="danger" label={copy.text === null ? c.dropOtherTitle : c.dropOther} onPress={() => { void change(page => dropCopy(page, copy)); }} />
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({ list: { gap: space.lg, paddingBottom: space.sm }, copy: { gap: space.sm } });
