import { ActivityIndicator, Platform, View } from 'react-native';

import { Button, Card, IconButton, ProgressBar, Row, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import { useOtaPending } from './ota';
import { useUpdate } from './useUpdate';
import { updateDateLabel } from './version';

/**
 * Settings: while the app is up to date, one row ("최신 버전 1.9.0" and a check button; `hideVersion` drops the number
 * where the screen shows it already); otherwise a card with the release notes and the update flow itself.
 */
export function UpdateCard({ hideVersion = false }: { hideVersion?: boolean }) {
  const { colors } = useTheme();
  const update = useUpdate();
  const { release, phase, installed } = update;
  // Downloaded by this check, or in the background when the app started.
  const otaReady = useOtaPending() || update.ota === 'ready';
  const busy = phase.name === 'downloading' || phase.name === 'installing';
  // "1.9.0 · 11월 24일 업데이트" while running an over-the-air update, "1.9.0 (10900)" on the APK's own code.
  const updated = updateDateLabel(update.runningUpdateDate, new Date());
  const current = (installed.version ?? '알 수 없음') + (updated ? ` · ${updated}` : installed.build ? ` (${installed.build})` : '');
  const quiet = !otaReady && !update.available && phase.name === 'idle' && update.ota !== 'downloading';

  if (quiet) {
    return (
      <View>
        <Row
          icon="check-circle" label="최신 버전" detail={hideVersion ? undefined : current}
          trailing={update.isChecking ? <ActivityIndicator size="small" color={colors.textMuted} style={{ width: 40 }} /> : (
            <IconButton name="refresh-cw" label="업데이트 확인" size={18} color={colors.textMuted} onPress={update.check} />
          )} />
        {update.checkFailed && !update.isChecking ? (
          <Txt variant="small" tone="danger" style={{ paddingBottom: space.sm }}>업데이트 정보를 가져오지 못했습니다.</Txt>
        ) : null}
      </View>
    );
  }

  const title = otaReady ? '업데이트 준비됨' : update.available ? `새 버전 ${release?.version}` : '최신 버전';

  return (
    <Card style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <Txt variant="bodyStrong">{title}</Txt>
        <Txt variant="small" tone="muted" tabular>현재 {current}</Txt>
      </View>

      {update.checkFailed && !update.isChecking ? (
        <Txt variant="small" tone="danger">업데이트 정보를 가져오지 못했습니다.</Txt>
      ) : null}

      {otaReady ? (
        <Txt variant="small" tone="muted">다시 시작하면 적용됩니다.</Txt>
      ) : null}
      {update.ota === 'downloading' ? <Txt variant="small" tone="muted" accessibilityLiveRegion="polite">새 버전을 다운로드하는 중…</Txt> : null}

      {!otaReady && update.available && release?.notes ? (
        <View style={{ backgroundColor: colors.surfaceMuted, borderRadius: 10, padding: space.md, gap: 4 }}>
          <Txt variant="small" numberOfLines={12}>{release.notes}</Txt>
        </View>
      ) : null}

      {update.required ? (
        <Txt variant="smallStrong">업데이트가 필요합니다.</Txt>
      ) : null}

      {phase.name === 'permission' ? (
        <View style={{ gap: space.sm }}>
          <Txt variant="small" tone="muted">
            ‘이 출처 허용’을 켜고 돌아오면 다운로드가 시작됩니다.
          </Txt>
          <Button label="설치 권한 설정 열기" icon="shield" onPress={update.openPermissionSettings} />
          <Button label="취소" kind="ghost" onPress={update.cancel} />
        </View>
      ) : null}

      {phase.name === 'downloading' ? (
        <View style={{ gap: space.sm }}>
          <ProgressBar value={phase.progress ?? 0} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Txt variant="small" tone="muted" accessibilityLiveRegion="polite">
              {phase.progress === null ? '다운로드 중…' : `다운로드 중 ${Math.round(phase.progress * 100)}%`}
            </Txt>
            <Button label="취소" kind="ghost" onPress={update.cancel} style={{ minHeight: 32, paddingHorizontal: space.sm }} />
          </View>
        </View>
      ) : null}

      {phase.name === 'installing' ? <Txt variant="small" tone="muted">설치 화면을 여는 중…</Txt> : null}
      {phase.name === 'error' ? <Txt variant="small" tone="danger" accessibilityLiveRegion="polite">{phase.message}</Txt> : null}

      {!otaReady && update.available && update.action === 'none' ? (
        <Txt variant="small" tone="muted">
          {Platform.OS === 'web' ? '앱 설치는 Android 기기에서 진행해 주세요.' : '이 버전의 설치 파일이 아직 준비되지 않았습니다.'}
        </Txt>
      ) : null}

      {phase.name === 'permission' || busy ? null : otaReady ? (
        <Button label="지금 다시 시작" icon="rotate-cw" onPress={update.restart} />
      ) : (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {update.action !== 'none' ? (
            <Button
              label={phase.name === 'error' ? '다시 시도' : '지금 업데이트'}
              icon="download" onPress={update.start} style={{ flex: 1 }} />
          ) : null}
          <Button
            label="업데이트 확인" kind="secondary" icon="refresh-cw"
            loading={update.isChecking} onPress={update.check} style={{ flex: 1 }} />
        </View>
      )}
    </Card>
  );
}
