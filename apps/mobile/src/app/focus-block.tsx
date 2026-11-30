import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, ScrollView, View } from 'react-native';

import { Button, Card, Chip, Header, IconButton, Screen, Txt } from '@/components/ui';
import { apps, guard, guardSettings, scopes } from '@/features/focusGuard/settings';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

export default function FocusBlock() {
  const settings = guardSettings.useValue();
  const [enabled, setEnabled] = useState(() => guard?.isEnabled() ?? false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') setEnabled(guard?.isEnabled() ?? false);
    });
    return () => sub.remove();
  }, []);

  function toggle(field: keyof typeof settings, key: string) {
    guardSettings.set(previous => {
      const list = previous[field];
      return { ...previous, [field]: list.includes(key) ? list.filter(item => item !== key) : [...list, key] };
    });
  }

  return (
    <Screen>
      <Header title="집중 앱 차단" left={<IconButton name="arrow-left" label="뒤로" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
        <Card style={{ gap: space.sm }}>
          <Txt variant="bodyStrong">{enabled ? '이 기기에서 차단 켜짐' : '이 기기에서 차단 꺼짐'}</Txt>
          <Txt variant="small" tone="muted">선택한 시간에 차단 앱을 열면 홈으로 돌아가요. 화면과 DM 내용은 읽지 않아요. 알림 미리보기는 휴대폰 알림 설정에서 조절할 수 있어요.</Txt>
          <Button label="접근성 설정 열기" kind="secondary" onPress={() => {
            try { if (guard) guard.openSettings(); else showToast('Android 앱에서 사용할 수 있어요.'); }
            catch { showToast('휴대폰 접근성 설정에서 DayFrame 집중 앱 차단을 선택해 주세요.'); }
          }} />
          {enabled ? null : <Txt variant="small" tone="muted">접근성 설정의 설치된 앱에서 ‘DayFrame 집중 앱 차단’을 켜 주세요.</Txt>}
        </Card>
        {(['apps', 'scopes'] as const).map(field => (
          <Card key={field} style={{ gap: space.sm }}>
            <Txt variant="bodyStrong">{field === 'apps' ? '차단할 앱' : '차단할 때'}</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {Object.entries(field === 'apps' ? apps : scopes).map(([key, label]) => (
                <Chip key={key} label={label} selected={settings[field].includes(key)} onPress={() => toggle(field, key)} />
              ))}
            </View>
            {field === 'scopes' ? <Txt variant="small" tone="muted">뽀모도로는 일시정지와 짧은 휴식까지 차단해요. 긴 휴식과 세션 종료 후에는 풀려요. 루틴은 선택한 루틴을 실행하는 동안 적용돼요.</Txt> : null}
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
}
