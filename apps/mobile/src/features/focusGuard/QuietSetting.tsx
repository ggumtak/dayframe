import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui';
import { dnd } from '@/features/focusDnd/native';
import { FOCUS_QUIET_OPTIONS } from '@/features/settings/labels';
import type { FocusQuiet } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock } from '@/features/settings/SettingsKit';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import { guard } from './settings';

const DESCRIPTIONS: Record<FocusQuiet, string> = {
  hide: '집중·루틴 중에는 허용 앱과 Dayframe 알림만 와요. 다른 앱 알림은 오자마자 치우고 끝나면 모아서 알려 줘요. 치우기 직전에 소리나 팝업이 아주 잠깐 날 수 있어요. 일시정지·휴식 중에는 평소대로 와요.',
  dnd: '집중·루틴 중에는 방해금지 모드를 켜요. 허용 앱 알림도 휴대폰 방해금지 설정에서 예외로 추가해야 와요. 일시정지·휴식 중에는 평소대로 와요.',
  off: '알림은 평소대로 와요.',
};

/**
 * 집중 · 루틴 중 알림: one setting for focus sessions and routine runs, shown in 집중 설정 and in 앱 차단 · 루틴
 * 허용 앱 alike. Putting notifications away needs 알림 접근; Do Not Disturb needs that or 방해 금지 접근 허용.
 */
export function QuietSetting() {
  const { focusQuiet } = usePersonalPrefs();
  const [listening, setListening] = useState(() => guard?.listenerEnabled?.() ?? false);
  const [dndAccess, setDndAccess] = useState(() => dnd?.hasAccess() ?? false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setListening(guard?.listenerEnabled?.() ?? false);
      setDndAccess(dnd?.hasAccess() ?? false);
    });
    return () => sub.remove();
  }, []);

  const needsListener = focusQuiet === 'hide' && !!guard?.openListenerSettings && !listening;
  const needsDnd = focusQuiet === 'dnd' && !!dnd && !listening && !dndAccess;
  return (
    <View style={styles.block}>
      <ChoiceBlock
        label="집중 · 루틴 중 알림" options={FOCUS_QUIET_OPTIONS} value={focusQuiet}
        description={needsListener
          ? '이 휴대폰에서 알림 접근을 한 번 허용하면 켜져요.'
          : needsDnd ? '이 휴대폰에서 방해금지 권한을 한 번 허용하면 켜져요.' : DESCRIPTIONS[focusQuiet]}
        onChange={(next) => setPersonalPrefs({ focusQuiet: next })} />
      {needsListener ? (
        <Button
          label="알림 접근 허용" kind="secondary"
          onPress={() => {
            try { guard?.openListenerSettings?.(); }
            catch { showToast('휴대폰 설정의 알림 접근에서 ‘Dayframe 집중 · 루틴 중 알림’을 켜 주세요.'); }
          }} />
      ) : null}
      {needsDnd ? (
        <Button
          label="방해금지 권한 허용" kind="secondary"
          onPress={() => {
            try { dnd?.openAccessSettings(); }
            catch { showToast('휴대폰 설정의 ‘방해 금지 접근 허용’에서 Dayframe을 켜 주세요.'); }
          }} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
});
