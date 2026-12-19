import { useEffect, useState } from 'react';
import { FlatList, Keyboard, Pressable, View } from 'react-native';

import { confirmCopy } from '@/components/confirmCopy';
import { Button, type IconName, Sheet, Txt } from '@/components/ui';
import { space } from '@/theme';

const PREVIEW_COUNT = 4;

/** Mounted inside Sheet so expansion and scroll position reset with the modal. */
export function ConfirmBody({ title, message, items = [] }: {
  title: string; message?: string; items?: readonly string[];
}) {
  const [expanded, setExpanded] = useState(false);
  // A keyboard already open behind the modal can predate its keyboard-avoidance listener.
  useEffect(() => { Keyboard.dismiss(); }, []);
  const more = items.length - PREVIEW_COUNT;
  return (
    <FlatList
      style={{ flexGrow: 0, flexShrink: 1, minHeight: 0, marginBottom: space.md }}
      keyboardShouldPersistTaps="handled"
      data={expanded ? items : items.slice(0, PREVIEW_COUNT)}
      initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
      keyExtractor={(_, index) => String(index)}
      ListHeaderComponent={<View style={{ gap: space.sm }}>
        <Txt variant="heading" accessibilityRole="header">{title}</Txt>
        {message ? <Txt tone="muted">{message}</Txt> : null}
      </View>}
      renderItem={({ item, index }) => (
        <View>
          <Txt style={{ marginTop: space.sm }}>• {item}</Txt>
          {more > 0 && index === PREVIEW_COUNT - 1 ? (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
              onPress={() => setExpanded(value => !value)}
              style={{ minHeight: 48, justifyContent: 'center' }}>
              <Txt variant="bodyStrong" tone="accent">{expanded ? confirmCopy.collapse : confirmCopy.more(more)}</Txt>
            </Pressable>
          ) : null}
        </View>
      )} />
  );
}

export function ConfirmSheet({
  visible,
  title,
  message,
  items,
  confirmLabel = '삭제',
  cancelLabel = '취소',
  confirmKind = 'danger',
  icon = 'trash-2',
  onConfirm,
  onClose,
}: {
  visible: boolean;
  title: string;
  message?: string;
  items?: readonly string[];
  confirmLabel?: string;
  cancelLabel?: string;
  confirmKind?: 'danger' | 'primary';
  /** Feather icon on the confirm button (defaults to `'trash-2'`; pass `null` to omit). */
  icon?: IconName | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose}>
      <ConfirmBody title={title} message={message} items={items} />
      <View style={{ flexShrink: 0, gap: space.sm }}>
        <Button
          style={{ paddingHorizontal: space.sm }}
          label={confirmLabel}
          kind={confirmKind}
          icon={icon ?? undefined}
          onPress={() => {
            onClose();
            onConfirm();
          }} />
        <Button label={cancelLabel} kind="secondary" style={{ paddingHorizontal: space.sm }} onPress={onClose} />
      </View>
    </Sheet>
  );
}
