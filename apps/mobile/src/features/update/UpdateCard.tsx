import { Platform, View } from 'react-native';

import { Button, Card, ProgressBar, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import { useApkClosing } from './apkClosing';
import { useOtaPending } from './ota';
import { useUpdate } from './useUpdate';
import { resolveUpdateMode, updateDateLabel } from './version';

export function UpdateCard() {
  const { colors } = useTheme();
  const update = useUpdate();
  const { release, phase, installed } = update;
  const closing = useApkClosing();
  // Downloaded by this check, or in the background when the app started.
  const otaReady = useOtaPending() || update.ota === 'ready';
  const mode = resolveUpdateMode({ available: update.available, required: update.required, otaReady });
  const showOta = mode === 'ota';
  const busy = phase.name === 'downloading' || phase.name === 'installing';
  const updated = updateDateLabel(update.runningUpdateDate, new Date());
  const current = (installed.version ?? '알 수 없음') + (updated ? ` · ${updated}` : '');
  const quiet = mode === 'none' && phase.name === 'idle' && update.ota !== 'downloading';

  if (quiet) {
    return (
      <Card style={{ gap: space.md }}>
        <Txt variant="bodyStrong" accessibilityLiveRegion="polite">
          {update.isChecking ? '업데이트 확인 중…' : update.checkFailed ? '업데이트를 확인하지 못했습니다' :
            update.lastChecked ? '최신 버전입니다' : '업데이트 확인'}
        </Txt>
        <Txt variant="small" tone="muted" tabular>현재 {current}</Txt>
        <Button label={update.checkFailed ? '다시 확인' : '업데이트 확인'} icon="refresh-cw"
          kind="secondary" loading={update.isChecking} onPress={update.check} />
      </Card>
    );
  }

  const title = showOta ? '업데이트 준비됨' : update.available ? `새 버전 ${release?.version}` : '앱 업데이트';

  return (
    <Card style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <Txt variant="bodyStrong">{title}</Txt>
        <Txt variant="small" tone="muted" tabular>현재 {current}</Txt>
      </View>

      {update.checkFailed && !update.isChecking ? (
        <Txt variant="small" tone="danger">업데이트 정보를 가져오지 못했습니다.</Txt>
      ) : null}

      {showOta ? (
        <Txt variant="small" tone="muted">다시 시작하면 적용됩니다.</Txt>
      ) : null}
      {update.ota === 'downloading' ? <Txt variant="small" tone="muted" accessibilityLiveRegion="polite">새 버전을 다운로드하는 중…</Txt> : null}

      {!showOta && update.available && release?.notes ? (
        <View style={{ backgroundColor: colors.surfaceMuted, borderRadius: 10, padding: space.md, gap: 4 }}>
          <Txt variant="small" numberOfLines={12}>{release.notes}</Txt>
        </View>
      ) : null}

      {update.required ? (
        <Txt variant="smallStrong" tone="danger">업데이트가 필요합니다.</Txt>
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

      {phase.name === 'installing' ? (
        <Txt variant="small" tone="muted" accessibilityLiveRegion="polite">
          {closing ? '앱이 곧 닫히고 설치가 진행됩니다. 잠시 후 다시 열어 주세요.' : '설치 화면을 여는 중…'}
        </Txt>
      ) : null}
      {phase.name === 'error' ? <Txt variant="small" tone="danger" accessibilityLiveRegion="polite">{phase.message}</Txt> : null}

      {!showOta && update.available && update.action === 'none' ? (
        <Txt variant="small" tone="muted">
          {Platform.OS === 'web' ? '앱 설치는 Android 기기에서 진행해 주세요.' : '이 버전의 설치 파일이 아직 준비되지 않았습니다.'}
        </Txt>
      ) : null}

      {phase.name === 'permission' || busy ? null : showOta ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label="지금 다시 시작" icon="rotate-cw" onPress={update.restart} style={{ flex: 1 }} />
          <Button
            label="업데이트 확인" kind="secondary" icon="refresh-cw"
            loading={update.isChecking} onPress={update.check} style={{ flex: 1 }} />
        </View>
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
