import { useEffect, useState } from 'react';
import { AppState, ScrollView, View } from 'react-native';

import { Button, Card, Chip, Header, IconButton, safeBack, Screen, Txt } from '@/components/ui';
import { apps, guard, guardSettings, scopes } from '@/features/focusGuard/settings';
import { AppPickerSheet } from '@/features/routineRun/AppPicker';
import { routineApps } from '@/features/routineRun/store';
import { useScreenContext } from '@/features/keyboard';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

/** One of the screen's two parts: blocking apps while focusing, and the apps a routine run lets through. */
function Section({ title }: { title: string }) {
  return <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ marginTop: space.sm }}>{title}</Txt>;
}

/** 앱 차단 · 루틴 허용 앱 (Android): what is blocked while focusing, and what a routine run allows and hides. */
export default function FocusBlock() {
  useScreenContext('settings');
  const settings = guardSettings.useValue();
  const [enabled, setEnabled] = useState(() => guard?.isEnabled() ?? false);
  const [listening, setListening] = useState(() => guard?.listenerEnabled?.() ?? false);
  const allowed = routineApps.useValue();
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      setEnabled(guard?.isEnabled() ?? false);
      setListening(guard?.listenerEnabled?.() ?? false);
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
      <Header title="앱 차단 · 루틴 허용 앱" left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 }}>
        <Section title="집중 중 차단할 앱" />
        <Card style={{ gap: space.sm }}>
          <Txt variant="bodyStrong">{enabled ? '이 기기에서 차단 켜짐' : '이 기기에서 차단 꺼짐'}</Txt>
          <Txt variant="small" tone="muted">선택한 시간에 차단 앱을 열면 홈으로 돌아가요. 화면과 DM 내용은 읽지 않아요. 알림 미리보기는 휴대폰 알림 설정에서 조절할 수 있어요.</Txt>
          <Button label="접근성 설정 열기" kind="secondary" onPress={() => {
            try { if (guard) guard.openSettings(); else showToast('Android 앱에서 사용할 수 있어요.'); }
            catch { showToast('휴대폰 접근성 설정에서 Dayframe 집중 앱 차단을 선택해 주세요.'); }
          }} />
          {enabled ? null : <Txt variant="small" tone="muted">접근성 설정의 설치된 앱에서 ‘Dayframe 집중 앱 차단’을 켜 주세요.</Txt>}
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

        <Section title="앱 연결 루틴 허용 앱 및 알림 숨김" />
        <Card style={{ gap: space.sm }}>
          <Txt variant="bodyStrong">루틴 실행 중 허용 앱</Txt>
          <Txt variant="small" tone="muted">루틴을 실행하는 동안에는 그 루틴의 앱과 여기 고른 앱만 열려요. 전화, 홈 화면, 설정, 시계는 언제나 열려요.</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {allowed.map(app => (
              <Chip key={app.package} icon="x" label={app.label} selected
                onPress={() => routineApps.set(list => list.filter(item => item.package !== app.package))} />
            ))}
            <Chip icon="plus" label="앱 추가" onPress={() => setPicking(true)} />
          </View>
        </Card>
        <Card style={{ gap: space.sm }}>
          <Txt variant="bodyStrong">{listening ? '루틴 중 알림 숨김 켜짐' : '루틴 중 알림 숨김 꺼짐'}</Txt>
          <Txt variant="small" tone="muted">루틴을 실행하는 동안 방해 금지 모드로 알림이 울리거나 뜨지 않고, 알림 창에는 그대로 남아요. 허용 앱 알림은 휴대폰 방해 금지 설정의 예외 앱에 추가하면 와요. 알림 내용은 읽지 않아요.</Txt>
          <Button label="알림 접근 설정 열기" kind="secondary" onPress={() => {
            try { if (guard?.openListenerSettings) guard.openListenerSettings(); else showToast('Android 앱의 새 버전에서 사용할 수 있어요.'); }
            catch { showToast('휴대폰 설정의 알림 접근에서 ‘Dayframe 루틴 중 알림 숨김’을 켜 주세요.'); }
          }} />
        </Card>
      </ScrollView>
      <AppPickerSheet
        visible={picking} title="루틴 중에 열어도 되는 앱" selected={allowed.map(app => app.package)}
        onPick={app => routineApps.set(list => list.some(item => item.package === app.package)
          ? list.filter(item => item.package !== app.package) : [...list, { package: app.package, label: app.label }])}
        onClose={() => setPicking(false)} />
    </Screen>
  );
}
