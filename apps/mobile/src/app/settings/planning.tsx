import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, TextInput, View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { dnd } from '@/features/focusDnd/native';
import { useScreenContext } from '@/features/keyboard';
import { validCutoff } from '@/features/planning/assistant';
import * as copy from '@/features/planning/copy';
import { finishPlanning, type PlanningConsent, type PlanningDevice } from '@/features/planning/native';
import { changePlanning, type PlanningOptions } from '@/features/planning/state';
import { usePlanning } from '@/features/planning/usePlanning';
import { usePlanningDevice } from '@/features/planning/usePlanningDevice';
import { PlanningHabits } from '@/features/planning/PlanningHabits';
import { openNotificationSettings, type PermissionState, reminderPermission, requestReminderPermission } from '@/features/reminders/notify';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { LinkRow, SettingsGroup, SettingsPage, ToggleRow } from '@/features/settings/SettingsKit';
import { accessPlanning } from '@/features/sync/storage';
import { parseTimeInput, timeInputText } from '@/features/tasks/timeInput';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import FocusLiveNotification from '../../../modules/focus-live-notification';

async function openAndroid(action: string, forApp = false) {
  try {
    const launcher = await import('expo-intent-launcher');
    const app = await import('expo-application');
    await launcher.startActivityAsync(action, forApp ? { data: 'package:' + app.applicationId } : {});
  } catch {
    await Linking.openSettings();
  }
}

function Help({ text, action, onPress }: { text: string; action: string; onPress: () => void | Promise<unknown> }) {
  return <View style={styles.help}>
    <Txt tone="muted" variant="small">{text}</Txt>
    <Button kind="secondary" label={action} onPress={() => {
      void Promise.resolve().then(onPress).catch(() => showToast(copy.planningError, { tone: 'error' }));
    }} />
  </View>;
}

function Cutoff({ minutes, save }: { minutes: number; save: (minutes: number) => Promise<boolean> }) {
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { colors } = useTheme();
  const [text, setText] = useState<string>();
  const start = dayStartHour * 60;
  const parsed = parseTimeInput(text ?? '');
  const valid = (value: number | null): value is number => validCutoff(value, dayStartHour);
  return <>
    <LinkRow label={copy.planningCutoff} icon="clock" detail={timeInputText(minutes, timeFormat)}
      onPress={() => setText(timeInputText(minutes))} />
    {!valid(minutes) ? <Txt tone="danger" variant="small" style={styles.note}>{copy.planningInvalidTime}</Txt> : null}
    <Sheet title={copy.planningCutoff} visible={text !== undefined} onClose={() => setText(undefined)}>
      <View style={{ gap: space.md }}>
        <Txt tone="muted" variant="small">{copy.planningOpenWindowHint(timeInputText(start, timeFormat))}</Txt>
        <TextInput autoFocus selectTextOnFocus value={text} accessibilityLabel={copy.planningCutoff}
          placeholder="12:00" placeholderTextColor={colors.textFaint} onChangeText={setText} maxLength={16}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        {!valid(parsed) ? <Txt tone="danger" variant="small">{copy.planningInvalidTime}</Txt> : null}
        <Button label={copy.planningSave} disabled={!valid(parsed)}
          onPress={async () => { if (valid(parsed) && await save(parsed)) setText(undefined); }} />
      </View>
    </Sheet>
  </>;
}

function QuietHelp({ device, enabled, quiet, enroll, release }: {
  device: PlanningDevice; enabled: boolean; quiet: boolean; enroll: () => Promise<void>; release: () => Promise<void>;
}) {
  const policy = () => dnd ? dnd.openAccessSettings() : openAndroid('android.settings.NOTIFICATION_POLICY_ACCESS_SETTINGS');
  const rules = () => openAndroid('android.settings.ZEN_MODE_SETTINGS');
  // A failed release must remain recoverable even after turning off either switch.
  if (device.status === 'RELEASE_PENDING') {
    return <Help text={copy.planningPending} action={device.policyAccess ? copy.planningRuleSettings : copy.planningAllowPolicy}
      onPress={device.policyAccess ? rules : policy} />;
  }
  if (!quiet) return null;
  if (!device.quietSupported) return <Txt style={styles.note} tone="muted">{copy.planningUnsupported}</Txt>;
  if (!enabled) return <Txt style={styles.note} tone="muted">{copy.planningNeedsDaily}</Txt>;
  if (!device.quietEnrolled) return <Help text={copy.planningOpenQuietHint} action={copy.planningDeviceOnly} onPress={enroll} />;
  if (!device.policyAccess || device.status === 'NO_ACCESS') {
    return <Help text={copy.planningNeedPolicy} action={copy.planningAllowPolicy} onPress={policy} />;
  }
  if (!device.exactAlarms || device.status === 'NO_ALARM') {
    return <Help text={copy.planningNeedExact} action={copy.planningAllowExact}
      onPress={() => openAndroid('android.settings.REQUEST_SCHEDULE_EXACT_ALARM', true)} />;
  }
  switch (device.status) {
    case 'RULE_UNAVAILABLE':
      return <>
        <Help text={copy.planningRuleError} action={copy.planningRuleSettings} onPress={rules} />
        <Button kind="ghost" label={copy.planningReconnect} onPress={enroll} />
      </>;
    case 'ACTIVE':
    case 'WAITING':
      return <Help text={device.status === 'ACTIVE' ? copy.planningActive : copy.planningWaiting}
        action={copy.planningRelease} onPress={release} />;
    case 'RELEASED':
    case 'OUTSIDE_WINDOW':
      return <Txt style={styles.note} variant="small" tone="muted">{copy.planningNotActive}</Txt>;
    default:
      return null;
  }
}

export default function PlanningSettingsScreen() {
  useScreenContext('settings');
  const plan = usePlanning();
  const { owner, date, settings, error, retry } = plan;
  const { device, refresh, failed } = usePlanningDevice(plan);
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const [notice, setNotice] = useState<PermissionState>();
  const [trouble, setTrouble] = useState(false);
  const writing = useRef(false);
  const checkNotice = useCallback(() => {
    if (Platform.OS === 'android') void reminderPermission().then(setNotice);
  }, []);
  useEffect(() => {
    if (!settings?.openOnBoot || !device?.bootEnrolled) return;
    checkNotice();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') checkNotice(); });
    return () => sub.remove();
  }, [checkNotice, settings?.openOnBoot, device?.bootEnrolled]);

  async function edit(patch: Partial<PlanningOptions>, consent?: PlanningConsent) {
    if (writing.current) return false;
    writing.current = true;
    try {
      await accessPlanning(owner, book => changePlanning(book, patch));
      await refresh(consent);
      return true;
    } catch {
      showToast(copy.planningError, { tone: 'error' });
      return false;
    } finally {
      writing.current = false;
    }
  }
  return <SettingsPage title={copy.planningSettingsTitle}>
    {!settings ? error ? <Help text={copy.planningError} action={copy.planningRetry} onPress={retry} />
      : <Txt>{copy.planningLoad}</Txt> : <>
      <SettingsGroup list note={copy.planningPhoneHint}>
        <ToggleRow icon="sunrise" label={copy.planningEnabled} description={copy.planningEnabledHint} value={settings.enabled}
          onValueChange={enabled => void edit({ enabled })} />
        <Divider />
        <ToggleRow icon="power" label={copy.planningBoot} description={copy.planningBootHint} value={settings.openOnBoot}
          onValueChange={openOnBoot => void edit({ openOnBoot }, openOnBoot ? 'boot' : 'removeBoot')} />
        {settings.openOnBoot && device ? !device.bootEnrolled ?
          <Help text={copy.planningBootHint} action={copy.planningDeviceOnly} onPress={() => refresh('boot')} /> : <>
            {notice && notice !== 'granted' ? <Help text={copy.planningNeedNotice}
              action={notice === 'denied' ? copy.planningNoticeSettings : copy.planningAllowNotice}
              onPress={async () => {
                if (notice === 'denied') await openNotificationSettings();
                else setNotice(await requestReminderPermission(true));
              }} /> : null}
            {!device.overlay ? <Help text={copy.planningNeedOverlay} action={copy.planningAllowOverlay} onPress={() =>
              FocusLiveNotification?.openOverlaySettings ? FocusLiveNotification.openOverlaySettings()
                : openAndroid('android.settings.action.MANAGE_OVERLAY_PERMISSION', true)} /> : null}
          </> : null}
      </SettingsGroup>
      <SettingsGroup list note={copy.planningOpenWindowHint(timeInputText(dayStartHour * 60, timeFormat))}>
        <ToggleRow label={copy.planningQuiet} icon="moon" value={settings.quietUntilDone} description={copy.planningOpenQuietHint}
          onValueChange={quietUntilDone => void edit({ quietUntilDone }, quietUntilDone ? 'quiet' : 'removeQuiet')} />
        {device ? <QuietHelp device={device} enabled={settings.enabled} quiet={settings.quietUntilDone}
          enroll={() => refresh('quiet')} release={async () => { await finishPlanning(owner, date, 'release'); await refresh(); }} /> : null}
        <Divider />
        <Cutoff minutes={settings.cutoffMinutes} save={cutoffMinutes => edit({ cutoffMinutes })} />
      </SettingsGroup>
      {failed ? <Help text={copy.planningError} action={copy.planningRetry} onPress={() => refresh()} />
        : device === null ? <Txt variant="small" tone="muted">{copy.planningUnavailable}</Txt> : null}
      {settings.openOnBoot && device ? <>
        <Button kind="ghost" label={copy.planningTrouble} onPress={() => setTrouble(!trouble)} />
        {trouble ? <Txt variant="small" tone="muted">{copy.planningSamsung}</Txt> : null}
      </> : null}
    </>}
    <PlanningHabits />
  </SettingsPage>;
}

const styles = StyleSheet.create({
  help: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
  note: { paddingHorizontal: space.md, paddingBottom: space.md },
  input: { borderWidth: 1, borderRadius: 12, padding: space.md, fontSize: 22, textAlign: 'center' },
});
