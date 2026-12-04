import { View } from 'react-native';

import { Button, type IconName, Sheet, Txt } from '@/components/ui';
import { space } from '@/theme';

/**
 * The confirmation for a delete or irreversible action (목록, 섹션, 저장 필터, 집중 기록, 로그아웃, ...): a title
 * that asks, one line saying what goes, a confirm button and 취소. A thing that can be restored gets an undo toast.
 */
export function ConfirmSheet({
  visible,
  title,
  message,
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
  confirmLabel?: string;
  cancelLabel?: string;
  confirmKind?: 'danger' | 'primary';
  /** Feather icon on the confirm button (defaults to `'trash-2'`; pass `null` to omit). */
  icon?: IconName | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      {message ? <Txt tone="muted" style={{ marginBottom: space.lg }}>{message}</Txt> : null}
      <View style={{ gap: space.sm }}>
        <Button
          label={confirmLabel}
          kind={confirmKind}
          icon={icon ?? undefined}
          onPress={() => {
            onClose();
            onConfirm();
          }} />
        <Button label={cancelLabel} kind="secondary" onPress={onClose} />
      </View>
    </Sheet>
  );
}
