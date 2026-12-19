import { useSyncExternalStore } from 'react';
import { ScrollView, View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { useBackup } from '@/features/backup/useBackup';
import { formatTrace, requestLog } from '@/features/diagnostics/requestLog';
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
  const latest = useSyncExternalStore(requestLog.subscribe, requestLog.latest, requestLog.latest);
  useScreenContext('settings');

  return (
    <SettingsPage title="데이터 · 백업 · 동기화">
      <SettingsGroup title="파일로 옮기기 · DayFrame v2" list
        note="허용된 폴더나 USB에 암호화되지 않은 .jsonl 파일로 저장해요. 오프라인에서는 기기에 있는 자료만 담아요. 설치 APK와 로그인 정보는 포함하지 않아요.">
        <LinkRow
          icon="upload" label="백업 내보내기" detail={backup.busy === 'export' ? '저장 중' : undefined}
          disabled={!!backup.busy} onPress={backup.exportNow} />
        <Divider inset={48} />
        <LinkRow
          icon="download" label="백업 가져오기" detail={backup.busy === 'pick' ? '확인 중' : '미리보기'}
          disabled={!!backup.busy} onPress={backup.pick} />
      </SettingsGroup>
      {backup.hasPending ? (
        <SettingsGroup title="이 기기에 가져온 자료" list
          note="가져온 할 일·목록·습관·집중 기록은 인터넷에 연결해 계정에 추가한 뒤 편집해 주세요. 과거 완료 이력은 이 기기에 보관해요.">
          <LinkRow icon="upload-cloud" label="계정에 없는 항목 추가" detail={backup.busy === 'send' ? '보내는 중' : undefined}
            disabled={!!backup.busy} onPress={backup.send} />
        </SettingsGroup>
      ) : null}

      <SettingsGroup title="동기화" list note="새 기기에서는 인터넷에 연결해 같은 계정으로 먼저 로그인해 주세요.">
        <InfoRow icon="refresh-cw" label="마지막 동기화" value={about.lastSync} />
        <Divider inset={48} />
        <InfoRow icon="book-open" label="일기 · 버킷리스트" value={records} />
      </SettingsGroup>

      <SettingsGroup title="기록" list note={latest && '최근 요청 실패 (UTC)\n' + formatTrace(latest)}>
        <LinkRow icon="check-circle" label="완료한 일" href="/completed" />
        <Divider inset={48} />
        <LinkRow icon="copy" label="오류 기록 복사" onPress={about.copyLog}
          detail={latest ? `오류 ${about.errorCount}개 · 요청 실패 ${requestLog.size}개` : `${about.errorCount}개`} />
      </SettingsGroup>

      <Sheet
        visible={!!backup.pending}
        onClose={() => {
          if (!backup.busy) backup.cancel();
        }}
        title="가져오기 미리보기">
        <ScrollView style={{ flexShrink: 1 }}>
          <Txt tone="muted" style={{ marginBottom: space.lg }}>{backup.pending}</Txt>
          <Txt variant="small" tone="muted" style={{ marginBottom: space.lg }}>
            기존 자료와 계정 설정을 유지해요. 버킷리스트·일기·일부 설정은 연결되면 자동으로 동기화돼요. 그 외 항목은 가져온 뒤 계정에 추가할 수 있어요.
          </Txt>
        </ScrollView>
        <View style={{ gap: space.sm }}>
          <Button label="가져오기" kind="primary" icon="download" loading={backup.busy === 'import'} onPress={backup.confirm} />
          <Button label="취소" kind="secondary" disabled={backup.busy === 'import'} onPress={backup.cancel} />
        </View>
      </Sheet>
    </SettingsPage>
  );
}
