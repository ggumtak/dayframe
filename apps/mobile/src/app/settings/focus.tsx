import { useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import { Button, Divider } from '@/components/ui';
import { BreakIdeasSheet } from '@/features/breakIdeas/BreakIdeas';
import { breakIdeas } from '@/features/breakIdeas/store';
import { useAbout } from '@/features/diagnostics/useAbout';
import { MinuteControl } from '@/features/focus/MinuteControl';
import { defaultFocusPrefs, FOCUS_LIMITS, setFocusPrefs, useFocusPrefs } from '@/features/focus/prefs';
import { dnd } from '@/features/focusDnd/native';
import { useScreenContext } from '@/features/keyboard';
import { FOCUS_GOAL_OPTIONS, FOCUS_SOUND_OPTIONS } from '@/features/settings/labels';
import { groupDefaults, groupIsDefault } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, InfoRow, LinkRow, ResetDefaults, SettingsGroup, SettingsPage, ToggleRow } from '@/features/settings/SettingsKit';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import FocusLiveNotification from '../../../modules/focus-live-notification';

const ROUND_CHOICES: readonly number[] = [2, 3, 4, 6];
const TIMER_LENGTHS = ['focusMinutes', 'shortBreakMinutes', 'longBreakMinutes', 'roundsBeforeLongBreak', 'timerMinutes'] as const;

/**
 * 집중 설정, all in one place: the timer lengths, the daily goal, what to do on a break, and what the phone does while
 * focusing (screen, 방해금지, status-bar and floating timers, the closing sound).
 */
export default function FocusSettings() {
  const prefs = usePersonalPrefs();
  const focus = useFocusPrefs();
  const about = useAbout();
  const ideas = breakIdeas.useValue();
  const [editingIdeas, setEditingIdeas] = useState(false);
  useScreenContext('settings');

  const lengthsDefault = TIMER_LENGTHS.every((key) => focus[key] === defaultFocusPrefs[key]);

  return (
    <SettingsPage title="집중 설정">
      <SettingsGroup title="뽀모도로">
        <MinuteControl
          plainLabel
          label="집중 시간" value={focus.focusMinutes} min={FOCUS_LIMITS.focus.min} max={FOCUS_LIMITS.focus.max} step={5}
          onChange={(focusMinutes) => setFocusPrefs({ focusMinutes })} />
        <MinuteControl
          plainLabel
          label="짧은 휴식" value={focus.shortBreakMinutes} min={FOCUS_LIMITS.shortBreak.min} max={FOCUS_LIMITS.shortBreak.max} step={1}
          onChange={(shortBreakMinutes) => setFocusPrefs({ shortBreakMinutes })} />
        <MinuteControl
          plainLabel
          label="긴 휴식" value={focus.longBreakMinutes} min={FOCUS_LIMITS.longBreak.min} max={FOCUS_LIMITS.longBreak.max} step={5}
          onChange={(longBreakMinutes) => setFocusPrefs({ longBreakMinutes })} />
        <ChoiceBlock
          label="긴 휴식 주기" options={ROUND_CHOICES.map((count) => ({ value: count, label: `${count}세트` }))}
          value={focus.roundsBeforeLongBreak} onChange={(roundsBeforeLongBreak) => setFocusPrefs({ roundsBeforeLongBreak })} />
      </SettingsGroup>

      <SettingsGroup title="타이머">
        <MinuteControl
          plainLabel
          label="기본 시간" value={focus.timerMinutes} min={FOCUS_LIMITS.focus.min} max={FOCUS_LIMITS.focus.max} step={5}
          onChange={(timerMinutes) => setFocusPrefs({ timerMinutes })} />
      </SettingsGroup>

      <SettingsGroup title="하루">
        <ChoiceBlock
          label="하루 집중 목표" options={FOCUS_GOAL_OPTIONS} value={prefs.focusDailyGoalMinutes}
          onChange={(focusDailyGoalMinutes) => setPersonalPrefs({ focusDailyGoalMinutes })} />
        <Divider />
        <LinkRow
          icon="coffee" label="쉬는 시간에 할 것" detail={ideas.length ? ideas.map((idea) => idea.text).join(' · ') : '없음'}
          onPress={() => setEditingIdeas(true)} />
      </SettingsGroup>

      <SettingsGroup title="집중하는 동안">
        <ToggleRow
          label="화면 켜짐 유지" value={prefs.focusKeepAwake}
          onValueChange={(focusKeepAwake) => setPersonalPrefs({ focusKeepAwake })} />
        <FocusDndRow value={prefs.focusDnd} />
        {Platform.OS === 'android' ? (
          about.openChipSettings ? (
            <LinkRow icon="clock" label="상태바 타이머" detail={about.chip} onPress={about.openChipSettings} external />
          ) : (
            <InfoRow icon="clock" label="상태바 타이머" value={about.chip} />
          )
        ) : null}
        {FocusLiveNotification?.setOverlayEnabled ? <FocusOverlayRow value={prefs.focusOverlay} /> : null}
      </SettingsGroup>

      <SettingsGroup title="끝날 때 소리">
        <ChoiceBlock
          label="집중과 휴식이 끝날 때" options={FOCUS_SOUND_OPTIONS} value={prefs.focusSound}
          description={prefs.focusSound === 'earphones'
            ? '이어폰을 꼈을 때만 미디어 볼륨으로 작게 울려요. 알림은 소리 없이 짧게 진동해요.'
            : prefs.focusSound === 'alert' ? '알림 소리와 진동으로 알려요.' : '소리 없이 짧게 진동해요.'}
          onChange={(focusSound) => setPersonalPrefs({ focusSound })} />
        {prefs.focusSound === 'earphones' && FocusLiveNotification?.previewChime ? (
          <Button label="미리 듣기" icon="headphones" kind="ghost" style={{ alignSelf: 'flex-start' }} onPress={() => {
            if (!FocusLiveNotification?.previewChime?.(true)) showToast('이어폰을 연결하면 들려요.');
          }} />
        ) : null}
      </SettingsGroup>

      {Platform.OS === 'android' ? (
        <SettingsGroup list>
          <LinkRow icon="shield" label="앱 차단 · 루틴 허용 앱" href="/focus-block" />
        </SettingsGroup>
      ) : null}

      <ResetDefaults
        screen="집중"
        items={['타이머 시간', '하루 집중 목표', '화면 켜짐 유지', '방해금지', '다른 앱 위에 타이머', '끝날 때 소리']}
        isDefault={lengthsDefault && groupIsDefault(prefs, 'focus')}
        onReset={() => {
          setFocusPrefs(Object.fromEntries(TIMER_LENGTHS.map((key) => [key, defaultFocusPrefs[key]])));
          setPersonalPrefs(groupDefaults('focus'));
          showToast('집중 설정을 기본값으로 되돌렸습니다.');
        }} />

      <BreakIdeasSheet visible={editingIdeas} onClose={() => setEditingIdeas(false)} />
    </SettingsPage>
  );
}

/** The timer pill over other apps: the switch, and the phone's 다른 앱 위에 표시 permission once per phone. */
function FocusOverlayRow({ value }: { value: boolean }) {
  const [granted, setGranted] = useState(() => FocusLiveNotification?.overlayAllowed?.() ?? false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setGranted(FocusLiveNotification?.overlayAllowed?.() ?? false);
    });
    return () => sub.remove();
  }, []);
  const needsAccess = value && !granted;
  return (
    <View style={styles.block}>
      <ToggleRow
        label="다른 앱 위에 타이머" value={value} onValueChange={(focusOverlay) => setPersonalPrefs({ focusOverlay })}
        description={needsAccess
          ? '이 휴대폰에서 ‘다른 앱 위에 표시’를 한 번 허용하면 켜져요.'
          : '다른 앱을 쓰는 동안 타이머가 왼쪽 위에 작게 떠요.'} />
      {needsAccess ? (
        <Button
          label="다른 앱 위에 표시 허용" kind="secondary"
          onPress={() => {
            try { FocusLiveNotification?.openOverlaySettings?.(); }
            catch { showToast('휴대폰 설정의 ‘다른 앱 위에 표시’에서 Dayframe을 켜 주세요.'); }
          }} />
      ) : null}
    </View>
  );
}

/** The switch is the same on every phone of the account; the system permission is given once per phone. */
function FocusDndRow({ value }: { value: boolean }) {
  const [granted, setGranted] = useState(() => dnd?.hasAccess() ?? false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setGranted(dnd?.hasAccess() ?? false);
    });
    return () => sub.remove();
  }, []);
  const needsAccess = value && !!dnd && !granted;
  return (
    <View style={styles.block}>
      <ToggleRow
        label="집중 중 방해금지" value={value} onValueChange={(focusDnd) => setPersonalPrefs({ focusDnd })}
        description={needsAccess
          ? '이 휴대폰에서 방해금지 권한을 한 번 허용하면 켜져요.'
          : '집중하는 동안만 켜지고 일시정지·휴식·종료 때 풀려요.'} />
      {needsAccess ? (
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
