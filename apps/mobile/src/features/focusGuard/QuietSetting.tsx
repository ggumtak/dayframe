import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui';
import { dnd } from '@/features/focusDnd/native';
import { FOCUS_QUIET_OPTIONS } from '@/features/settings/labels';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, LinkRow, ToggleRow } from '@/features/settings/SettingsKit';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import { guard } from './settings';

type Shown = 'mirror' | 'hide' | 'dnd' | 'off';

const DESCRIPTIONS: Record<Shown, string> = {
  mirror: '집중·루틴 중에는 허용 앱 알림만 Dayframe이 대신 알려 주고, 나머지는 끝날 때까지 알림 창에도 보이지 않게 숨겨요. 전화와 알람은 휴대폰 방해금지 설정대로 와요.',
  hide: '방해금지 권한이 없어 지금은 다른 앱 알림을 오자마자 치우는 방식이라, 첫 소리와 팝업은 막지 못해요. 방해금지 권한을 허용하면 완전히 조용해져요.',
  dnd: '집중·루틴 중에는 모든 알림을 끝날 때까지 알림 창에도 보이지 않게 숨겨요. 전화와 알람, 휴대폰 방해금지 설정에서 예외로 둔 앱은 와요.',
  off: '알림은 평소대로 와요.',
};

/** Whether Dayframe's alerts may pass Do Not Disturb on this phone (an older Android build: assume not). */
const readMirror = (): boolean => {
  if (!guard) return true; // Not Android: nothing to fall back from.
  try {
    return guard.mirrorReady?.() ?? false;
  } catch {
    return false;
  }
};

/** Dayframe left Do Not Disturb on and can no longer turn it off (방해 금지 접근 taken back). */
const readStuck = (): boolean => {
  try {
    return guard?.quietStuck?.() ?? false;
  } catch {
    return false;
  }
};

/**
 * 집중 · 루틴 중 알림: one setting for focus sessions and routine runs, shown in 집중 설정 and in 앱 차단 · 루틴
 * 허용 앱 alike. 허용 앱 알림만 받기 needs 알림 접근 (to see what arrives) and 방해 금지 접근 (to let Dayframe's alerts
 * through Do Not Disturb); without the second it falls back to putting notifications away, and says so.
 */
export function QuietSetting() {
  const { focusQuiet, focusQuietBreaks } = usePersonalPrefs();
  const [listening, setListening] = useState(() => guard?.listenerEnabled?.() ?? false);
  // Allowed in 알림 접근 is not the same as connected; an older app build cannot tell, so it counts as connected.
  const [connected, setConnected] = useState(() => guard?.listenerConnected?.() ?? true);
  const [dndAccess, setDndAccess] = useState(() => dnd?.hasAccess() ?? false);
  const [mirror, setMirror] = useState(readMirror);
  const [stuck, setStuck] = useState(readStuck);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setListening(guard?.listenerEnabled?.() ?? false);
      setConnected(guard?.listenerConnected?.() ?? true);
      setDndAccess(dnd?.hasAccess() ?? false);
      setMirror(readMirror());
      setStuck(readStuck());
    });
    return () => sub.remove();
  }, []);

  const needsListener = !stuck && focusQuiet === 'hide' && !!guard?.openListenerSettings && (!listening || !connected);
  // Without 방해 금지 접근 Dayframe cannot alert through Do Not Disturb, nor (without notification access) switch it.
  const needsDnd = !!dnd
    && (stuck || (focusQuiet === 'hide' && !mirror) || (focusQuiet === 'dnd' && !listening && !dndAccess));
  const description = stuck
    ? '방해금지 권한이 꺼져서 Dayframe이 바꾼 방해금지를 되돌리지 못했어요. 권한을 다시 허용하면 바로 되돌려요.'
    : needsListener
    ? (listening
      ? '알림 접근이 허용돼 있지만 연결되지 않았어요. 알림 접근에서 껐다가 다시 켜 주세요.'
      : '이 휴대폰에서 알림 접근을 한 번 허용하면 켜져요.')
    : focusQuiet === 'dnd' && needsDnd ? '이 휴대폰에서 방해금지 권한을 한 번 허용하면 켜져요.'
      : DESCRIPTIONS[focusQuiet === 'hide' ? (mirror ? 'mirror' : 'hide') : focusQuiet];
  return (
    <View style={styles.block}>
      <ChoiceBlock
        label="집중 · 루틴 중 알림" options={FOCUS_QUIET_OPTIONS} value={focusQuiet} description={description}
        onChange={(next) => setPersonalPrefs({ focusQuiet: next })} />
      {needsListener ? (
        <Button
          label={listening ? '알림 접근 열기' : '알림 접근 허용'} kind="secondary"
          onPress={() => {
            try { guard?.openListenerSettings?.(); }
            catch { showToast('휴대폰 설정의 알림 접근에서 ‘Dayframe 집중 · 루틴 중 알림’을 켜 주세요.'); }
          }} />
      ) : null}
      {!needsListener && needsDnd ? (
        <Button
          label="방해금지 권한 허용" kind="secondary"
          onPress={() => {
            try { dnd?.openAccessSettings(); }
            catch { showToast('휴대폰 설정의 ‘방해 금지 접근 허용’에서 Dayframe을 켜 주세요.'); }
          }} />
      ) : null}
      {focusQuiet === 'off' ? null : (
        <ToggleRow
          label="휴식 · 일시정지 중에도 숨기기" value={focusQuietBreaks}
          description={focusQuietBreaks
            ? '집중을 시작해서 끝낼 때까지 이어져요. 일시정지는 1시간이 지나면 풀려요.'
            : '뽀모도로 휴식과 일시정지 중에는 알림이 평소대로 와요.'}
          onValueChange={(next) => setPersonalPrefs({ focusQuietBreaks: next })} />
      )}
      {focusQuiet !== 'off' && guard?.openZenSettings ? (
        <LinkRow
          icon="moon" label="휴대폰 방해금지 설정" external
          onPress={() => {
            try { guard?.openZenSettings?.(); }
            catch { showToast('휴대폰 설정에서 방해 금지를 열어 주세요.'); }
          }} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
});
