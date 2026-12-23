import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Card, Loading, Txt } from '@/components/ui';
import { CARD_GAP, CARD_INSET, space } from '@/theme';

import * as c from './copy';
import type { EbookReplica } from './ebook';
import type { ReadingView } from './model';
import type { useReading } from './useReading';

export type Panel = { kind: 'goal' | 'add' | 'order' | 'history' | 'review' }
  | { kind: 'log' | 'manage' | 'edit'; bookId: string; date?: string }
  /** Right after 완독. `text` is what a toast would have said. */
  | { kind: 'finished'; bookId: string; text: string };
export type EditorProps = { owner: string; view: ReadingView; show: (panel: Panel) => void; close: () => void;
  /** Null when e-book rows can't be read on this device. */
  ebooks: EbookReplica | null };

export function ReadingState({ state }: { state: ReturnType<typeof useReading> }) {
  const [queued, setQueued] = useState(false);
  if (!state.protected && !state.failed) return <Loading />;
  return (
    <Card style={s.stack}>
      <Txt variant="bodyStrong" accessibilityRole="alert">{state.protected ? c.protectedTitle : state.oversized ? c.tooLarge : c.loadError}</Txt>
      {state.protected ? <Txt variant="small" tone="muted">{c.protectedDetail}</Txt> : null}
      {queued && state.protected ? <Txt variant="small" tone="muted">{c.retryQueued}</Txt> : null}
      <Button kind="secondary" icon="refresh-cw" label={c.retry} onPress={() => {
        setQueued(state.protected);
        state.retry();
      }} />
    </Card>
  );
}

export function Notice({ text }: { text?: string }) {
  return text ? <Txt tone="muted" variant="small" accessibilityRole="alert">{text}</Txt> : null;
}

export function Heading({ title, action }: { title: string; action?: React.ReactNode }) {
  return <View style={s.between}>
    <Txt variant="section" tone="muted" accessibilityRole="header" style={s.own}>{title}</Txt>
    {action}
  </View>;
}

export const s = StyleSheet.create({
  screen: { paddingHorizontal: CARD_INSET, paddingTop: space.xs, paddingBottom: space.xxl, gap: CARD_GAP },
  stack: { gap: space.md },
  group: { gap: space.sm },
  tight: { gap: space.xs },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  between: { flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  /** Fills the line, or takes one of its own when large text needs it. */
  own: { flexGrow: 1, flexShrink: 1 },
  sheet: { gap: space.md, paddingBottom: space.sm },
  actions: { flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 1, columnGap: space.md },
  compact: { paddingVertical: space.xs },
  line: { minHeight: 48, paddingVertical: space.sm },
});
