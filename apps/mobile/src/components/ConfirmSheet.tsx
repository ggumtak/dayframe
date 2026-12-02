import { View } from 'react-native';

import { Button, Sheet, Txt } from '@/components/ui';
import { space } from '@/theme';

/**
 * The confirmation for a delete that cannot be undone (목록, 섹션, 저장 필터, 집중 기록, ...): a title that asks, one
 * line saying what goes, a danger button and 취소. A thing that can be restored gets an undo toast instead.
 */
export function ConfirmSheet({ visible, title, message, confirmLabel = '삭제', onConfirm, onClose }: {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      {message ? <Txt tone="muted" style={{ marginBottom: space.lg }}>{message}</Txt> : null}
      <View style={{ gap: space.sm }}>
        <Button
          label={confirmLabel} kind="danger" icon="trash-2"
          onPress={() => {
            onClose();
            onConfirm();
          }} />
        <Button label="취소" kind="secondary" onPress={onClose} />
      </View>
    </Sheet>
  );
}
