import { View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { useBackup } from '@/features/backup/useBackup';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { InfoRow, LinkRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { useRecordSyncStatus } from '@/features/sync/useRecordSync';
import { space } from '@/theme';

/** 데이터 · 백업 · 동기화: the backup file, how sync stands, the finished-task record, and the error log. */
export default function DataSettings() {
  const backup = useBackup();
  const about = useAbout();
  const records = useRecordSyncStatus();
  useScreenContext('settings');

  return (
    <SettingsPage title="데이터 · 백업 · 동기화">
      <SettingsGroup title="백업" list note="할 일·습관·일기와 설정을 한 파일로 저장하고 복원해요.">
        <LinkRow
          icon="upload" label="백업 내보내기" detail={backup.exporting ? '저장 중' : undefined}
          disabled={backup.exporting}
          onPress={backup.exportNow} />
        <Divider inset={48} />
        <LinkRow
          icon="download" label="백업 가져오기" detail={backup.importing ? '복원 중' : undefined}
          disabled={backup.importing}
          onPress={backup.pick} />
      </SettingsGroup>

      <SettingsGroup title="동기화" list>
        <InfoRow icon="refresh-cw" label="마지막 동기화" value={about.lastSync} />
        <Divider inset={48} />
        <InfoRow icon="book-open" label="일기 · 개인 기록" value={records} />
      </SettingsGroup>

      <SettingsGroup title="기록" list>
        <LinkRow icon="check-circle" label="완료한 일" href="/completed" />
        <Divider inset={48} />
        <LinkRow icon="copy" label="오류 기록 복사" detail={`${about.errorCount}개`} onPress={about.copyLog} />
      </SettingsGroup>

      <Sheet
        visible={!!backup.pending}
        onClose={() => {
          if (!backup.importing) backup.cancel();
        }}
        title="백업을 가져올까요?">
        <Txt tone="muted" style={{ marginBottom: space.lg }}>{backup.pending}</Txt>
        <View style={{ gap: space.sm }}>
          <Button label="가져오기" kind="primary" icon="download" loading={backup.importing} onPress={backup.confirm} />
          <Button label="취소" kind="secondary" disabled={backup.importing} onPress={backup.cancel} />
        </View>
      </Sheet>
    </SettingsPage>
  );
}
