import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui';
import { dnd } from '@/features/focusDnd/native';
import { FOCUS_QUIET_OPTIONS } from '@/features/settings/labels';
import type { FocusQuiet } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, ToggleRow } from '@/features/settings/SettingsKit';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import { guard } from './settings';

const DESCRIPTIONS: Record<FocusQuiet, string> = {
  hide: '집중·루틴 중에는 허용 앱과 Dayframe 알림만 남겨요. 다른 앱 알림은 오자마자 치웠다가 끝나면 소리 없이 알림 창에 다시 넣어 줘요. 다만 휴대폰이 먼저 울리고 띄우기 때문에 첫 소리와 팝업은 막지 못해요. 완전히 조용히 하려면 방해금지 켜기를 고르세요.',
  dnd: '집중·루틴 중에는 방해금지 모드를 켜요. 허용 앱 알림도 휴대폰 방해금지 설정에서 예외로 추가해야 와요.',
  off: '알림은 평소대로 와요.',
};

/**
 * 집중 · 루틴 중 알림: one setting for focus sessions and routine runs, shown in 집중 설정 and in 앱 차단 · 루틴
 * 허용 앱 alike. Putting notifications away needs 알림 접근; Do Not Disturb needs that or 방해 금지 접근 허용.
 */
export function QuietSetting() {
  const { focusQuiet, focusQuietBreaks } = usePersonalPrefs();
  const [listening, setListening] = useState(() => guard?.listenerEnabled?.() ?? false);
  // Allowed in 알림 접근 is not the same as connected; an older app build cannot tell, so it counts as connected.
  const [connected, setConnected] = useState(() => guard?.listenerConnected?.() ?? true);
  const [dndAccess, setDndAccess] = useState(() => dnd?.hasAccess() ?? false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setListening(guard?.listenerEnabled?.() ?? false);
      setConnected(guard?.listenerConnected?.() ?? true);
      setDndAccess(dnd?.hasAccess() ?? false);
    });
    return () => sub.remove();
  }, []);

  const needsListener = focusQuiet === 'hide' && !!guard?.openListenerSettings && (!listening || !connected);
  const needsDnd = focusQuiet === 'dnd' && !!dnd && !listening && !dndAccess;
  return (
    <View style={styles.block}>
      <ChoiceBlock
        label="집중 · 루틴 중 알림" options={FOCUS_QUIET_OPTIONS} value={focusQuiet}
        description={needsListener
          ? (listening
            ? '알림 접근이 허용돼 있지만 연결되지 않았어요. 알림 접근에서 껐다가 다시 켜 주세요.'
            : '이 휴대폰에서 알림 접근을 한 번 허용하면 켜져요.')
          : needsDnd ? '이 휴대폰에서 방해금지 권한을 한 번 허용하면 켜져요.' : DESCRIPTIONS[focusQuiet]}
        onChange={(next) => setPersonalPrefs({ focusQuiet: next })} />
      {focusQuiet === 'off' ? null : (
        <ToggleRow
          label="휴식 · 일시정지 중에도 숨기기" value={focusQuietBreaks}
          description={focusQuietBreaks
            ? '집중을 시작해서 끝낼 때까지 이어져요. 일시정지는 1시간이 지나면 풀려요.'
            : '뽀모도로 휴식과 일시정지 중에는 알림이 평소대로 와요.'}
          onValueChange={(next) => setPersonalPrefs({ focusQuietBreaks: next })} />
      )}
      {needsListener ? (
        <Button
          label={listening ? '알림 접근 열기' : '알림 접근 허용'} kind="secondary"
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
