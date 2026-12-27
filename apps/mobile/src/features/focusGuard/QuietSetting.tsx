import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { Button, Divider } from '@/components/ui';
import { dnd } from '@/features/focusDnd/native';
import { FOCUS_QUIET_OPTIONS } from '@/features/settings/labels';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, LinkRow, ToggleRow } from '@/features/settings/SettingsKit';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import { guard } from './settings';

type Shown = 'mirror' | 'hide' | 'dnd' | 'off';

const DESCRIPTIONS: Record<Shown, string> = {
  mirror: '허용 앱 알림만 전달하고 나머지는 끝날 때까지 숨겨요.',
  hide: '방해 금지 권한을 허용하면 소리·팝업까지 완전히 숨겨요.',
  dnd: '전화·알람·예외 앱을 제외한 모든 알림을 숨겨요.',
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
  const { focusQuiet, focusQuietBreaks, focusQuietUntilRoutinesDone } = usePersonalPrefs();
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
    ? '방해 금지 권한을 다시 허용하면 이전 상태로 되돌려요.'
    : needsListener
      ? (listening
        ? '알림 읽기 권한이 끊겼어요. 설정에서 껐다가 다시 켜 주세요.'
        : '알림 읽기 권한을 허용하면 Dayframe이 휴대폰에 온 알림을 읽고, 집중이나 루틴 중에는 잠시 치워 둬요. 치운 알림 내용은 이 휴대폰에만 저장했다가 끝나면 다시 보여 줘요.')
      : focusQuiet === 'dnd' && needsDnd
        ? '방해 금지 권한을 허용하면 바로 적용돼요.'
        : DESCRIPTIONS[focusQuiet === 'hide' ? (mirror ? 'mirror' : 'hide') : focusQuiet];
  return (
    <View>
      <ChoiceBlock
        icon="bell-off"
        label="집중 · 루틴 중 알림" options={FOCUS_QUIET_OPTIONS} value={focusQuiet} description={description}
        onChange={(next) => setPersonalPrefs({ focusQuiet: next })} />
      {needsListener ? (
        <View style={styles.actionWrap}>
          <Button
            label={listening ? '알림 읽기 권한 열기' : '알림 읽기 권한 허용'} kind="secondary"
            onPress={() => {
              try { guard?.openListenerSettings?.(); }
              catch { showToast('휴대폰 설정의 알림 접근에서 ‘Dayframe 집중 · 루틴 중 알림’을 켜 주세요.', { why: 'blocked' }); }
            }} />
        </View>
      ) : null}
      {!needsListener && needsDnd ? (
        <View style={styles.actionWrap}>
          <Button
            label="방해 금지 권한 허용" kind="secondary"
            onPress={() => {
              try { dnd?.openAccessSettings(); }
              catch { showToast('휴대폰 설정의 ‘방해 금지 접근 허용’에서 Dayframe을 켜 주세요.', { why: 'blocked' }); }
            }} />
        </View>
      ) : null}
      {focusQuiet === 'off' ? null : (
        <>
          <Divider />
          <ToggleRow
            icon="pause-circle"
            label="휴식 · 일시정지 중에도 숨기기" value={focusQuietBreaks}
            description={focusQuietBreaks
              ? '짧은 휴식과 일시정지(최대 1시간) 중에도 알림을 숨기고, 긴 휴식엔 자동으로 풀려요.'
              : '휴식과 일시정지 중에는 알림이 평소대로 와요.'}
            onValueChange={(next) => setPersonalPrefs({ focusQuietBreaks: next })} />
          <Divider />
          <ToggleRow
            icon="check-square"
            label="오늘 루틴 완료까지 유지" value={focusQuietUntilRoutinesDone}
            description={focusQuietUntilRoutinesDone
              ? '오늘 예정된 루틴을 다 마칠 때까지 유지하며, 긴 휴식엔 자동으로 풀려요.'
              : '집중이나 루틴을 실행할 때만 알림을 숨겨요.'}
            onValueChange={(next) => setPersonalPrefs({ focusQuietUntilRoutinesDone: next })} />
        </>
      )}
      {focusQuiet !== 'off' && guard?.openZenSettings ? (
        <>
          <Divider />
          <LinkRow
            icon="moon" label="휴대폰 방해 금지 설정" external
            onPress={() => {
              try { guard?.openZenSettings?.(); }
              catch { showToast('휴대폰 설정에서 방해 금지를 열어 주세요.', { why: 'blocked' }); }
            }} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  actionWrap: { paddingTop: space.xs, paddingBottom: space.md },
});

