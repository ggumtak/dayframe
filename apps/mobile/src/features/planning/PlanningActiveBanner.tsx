import { router, useSegments } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, formatTime, Temporal } from '@/lib/dates';
import { space, useTheme } from '@/theme';

import * as copy from './copy';
import type { PlanningDevice } from './native';
import { planningWindow } from './state';
import { usePlanning } from './usePlanning';
import { usePlanningDeviceSnapshot } from './usePlanningDeviceSnapshot';

// Whether the banner currently owns the top safe area, for the shell's TopChromeInsetContext.
let shown = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const read = () => shown;
function setShown(next: boolean) {
  if (shown === next) return;
  shown = next;
  listeners.forEach(fn => fn());
}
export const usePlanningBannerShown = () => useSyncExternalStore(subscribe, read, read);

type Status = PlanningDevice['status'];
const visible = (status: Status | undefined): status is 'ACTIVE' | 'WAITING' | 'RELEASE_PENDING' =>
  status === 'ACTIVE' || status === 'WAITING' || status === 'RELEASE_PENDING';

/**
 * A slim line while planning quiet is on (or waiting, or failed to release), with a way back to the
 * planning screen. Hidden on the planning screens themselves. No timer unless it is shown.
 */
export function PlanningActiveBanner({ belowTopBar }: { belowTopBar: boolean }) {
  const { account } = useSession();
  const device = usePlanningDeviceSnapshot<PlanningDevice>(account?.id ?? '');
  const segments = useSegments() as readonly string[];
  const here = segments[0] === 'morning-plan' || (segments[0] === 'settings' && segments[1] === 'planning');
  const status = !here && device ? device.status : undefined;
  const show = visible(status);
  useEffect(() => { if (!show) setShown(false); }, [show]);
  return show ? <Timed status={status} belowTopBar={belowTopBar} /> : null;
}

/**
 * Mounted only while the device reports quiet, so the minute clock never runs otherwise. Decides the cutoff
 * before publishing `shown`: the shell gives the top safe area back as soon as the banner hides itself.
 */
function Timed({ status, belowTopBar }: { status: 'ACTIVE' | 'WAITING' | 'RELEASE_PENDING'; belowTopBar: boolean }) {
  const { settings } = usePlanning();
  const { dayStartHour } = usePersonalPrefs();
  const minute = useMinute();
  const failed = status === 'RELEASE_PENDING';
  let ended = false;
  if (!failed && settings) {
    try {
      const now = Temporal.Instant.fromEpochMilliseconds(minute * 60_000).toZonedDateTimeISO(deviceTimeZone());
      ended = now.epochMilliseconds >= planningWindow(now, dayStartHour, settings.cutoffMinutes).endMs;
    } catch { /* An out-of-range preference only hides the cutoff time. */ }
  }
  useEffect(() => { setShown(!ended); }, [ended]);
  useEffect(() => () => setShown(false), []);
  return ended ? null : <Banner status={status} belowTopBar={belowTopBar} />;
}

function Banner({ status, belowTopBar }: { status: 'ACTIVE' | 'WAITING' | 'RELEASE_PENDING'; belowTopBar: boolean }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { settings } = usePlanning();
  const { timeFormat } = usePersonalPrefs();
  const failed = status === 'RELEASE_PENDING';
  const title = failed ? copy.planningPending : status === 'ACTIVE' ? copy.planningActive : copy.planningWaiting;
  const detail = !failed && settings ? copy.planningBannerUntil(formatTime(settings.cutoffMinutes, timeFormat)) : undefined;
  const action = failed ? copy.planningRuleSettings : copy.planningBannerReturn;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${action}`}
      onPress={() => router.push(failed ? '/settings/planning' : '/morning-plan')}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.xs,
        paddingTop: (belowTopBar ? 0 : insets.top) + space.xs, minHeight: 36,
        backgroundColor: failed ? colors.dangerSoft : colors.accentSoft, opacity: pressed ? 0.7 : 1,
      })}>
      <Icon name={failed ? 'alert-circle' : 'moon'} size={14} color={failed ? colors.danger : colors.accentText} />
      <View style={{ flex: 1 }}>
        <Txt variant="smallStrong" tone={failed ? 'danger' : 'accent'} numberOfLines={failed ? 2 : 1}>{title}</Txt>
        {detail ? <Txt variant="caption" tone="muted" numberOfLines={1}>{detail}</Txt> : null}
      </View>
      <Txt variant="smallStrong" tone={failed ? 'danger' : 'accent'}>{action}</Txt>
      <Icon name="chevron-right" size={14} color={colors.textMuted} />
    </Pressable>
  );
}
