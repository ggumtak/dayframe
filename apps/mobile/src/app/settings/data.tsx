import { useSyncExternalStore } from 'react';
import { ScrollView, View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { useBackup } from '@/features/backup/useBackup';
import { relativeTime } from '@/features/diagnostics/log';
import { requestLog } from '@/features/diagnostics/requestLog';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { LinkRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { SyncGroup } from '@/features/sync/SyncGroup';
import { space } from '@/theme';

/** 데이터 · 백업 · 동기화: the backup file, how sync stands, the finished-task record, and the error log. */
export default function DataSettings() {
  const backup = useBackup();
  const about = useAbout();
  const latest = useSyncExternalStore(requestLog.subscribe, requestLog.latest, requestLog.latest);
  useScreenContext('settings');

  return (
    <SettingsPage title="데이터 · 백업 · 동기화">
      <SettingsGroup title="백업과 복원" list
        note="파일을 가진 사람은 누구나 볼 수 있으니 안전한 곳에 보관하세요. 인터넷이 없으면 이 휴대폰 기록만 담겨요.">
        <LinkRow
          icon="upload" label="백업 내보내기"
          detail={backup.busy === 'export' ? '저장 중' : backup.lastBackup === undefined ? undefined
            : backup.lastBackup === null ? '이 기기 백업 기록 없음'
              : '마지막 백업 · ' + relativeTime(backup.lastBackup, Math.max(about.now, backup.lastBackup))}
          disabled={!!backup.busy} onPress={backup.exportNow} />
        <Divider inset={48} />
        <LinkRow
          icon="download" label="백업 가져오기" detail={backup.busy === 'pick' ? '확인 중' : '내용 확인 후 없는 기록만 복원'}
          disabled={!!backup.busy} onPress={backup.pick} />
      </SettingsGroup>
      {backup.hasPending ? (
        <SettingsGroup title="이 기기에 가져온 기록" list
          note="가져온 할 일·목록·습관·집중 기록은 인터넷에 연결해 계정에 추가한 뒤 수정해 주세요. 예전 완료 기록은 이 기기에 보관해요.">
          <LinkRow icon="upload-cloud" label="계정에 없는 항목 추가" detail={backup.busy === 'send' ? '보내는 중' : undefined}
            disabled={!!backup.busy} onPress={backup.send} />
        </SettingsGroup>
      ) : null}

      <SyncGroup lastSync={about.lastSync} note="새 기기에서는 인터넷에 연결해 같은 계정으로 먼저 로그인해 주세요." />

      <SettingsGroup title="기록" list>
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
            기존 기록과 계정 설정은 그대로 유지돼요. 버킷리스트·일기·일부 설정은 인터넷에 연결되면 자동으로 동기화돼요. 그 외 항목은 가져온 뒤 계정에 추가할 수 있어요.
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
