import { type Href, router, usePathname, useRootNavigationState } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { dailyReady, dailyResolution, eveningDone, subscribeDaily } from '@/features/insights/daily';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { registerAccountStoreReset } from '@/lib/localStore';

import resolutionWall from '../../../modules/resolution-wall';
import { saveResolution } from './render';
import { EVENING_HOUR, widgetResolution } from './resolution';

// Another account on this phone: the last one's 다짐 leaves the lock screen and the widget first.
registerAccountStoreReset(() => Promise.all([saveResolution(null), resolutionWall?.forget()]).then(() => {}));

function publish(dayStartHour: number): void {
  if (!claimedAccountId()) return;
  const today = logicalToday(deviceTimeZone(), dayStartHour).toString();
  const resolution = widgetResolution(today, dailyResolution, eveningDone);
  void saveResolution(resolution).catch(() => {});
  void resolutionWall?.setText(resolution?.text ?? null).catch(() => {});
  resolutionWall?.setTurns(dayStartHour, EVENING_HOUR);
}

const CAPTURE = '/resolution/capture';

/**
 * Opens what other apps shared, all of it together since the screen takes one text at a time. It leaves Android's side only
 * once the screen is there: right after a sign-in or a cold start the routes may still change under the first try.
 */
function useSharedText(): void {
  const pathname = usePathname();
  const ready = !!useRootNavigationState()?.key;
  const [waiting, setWaiting] = useState<string[]>([]);
  const opened = useRef<string[] | null>(null), done = useRef<string[] | null>(null);
  useEffect(() => {
    const look = () => { const texts = resolutionWall?.waitingShared(); if (texts?.length) setWaiting(texts); };
    look();
    const shared = resolutionWall?.addListener('onShared', look);
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => { shared?.remove(); app.remove(); };
  }, []);
  useEffect(() => {
    if (!waiting.length || !ready || pathname === '/sign-in' || done.current === waiting) return;
    const there = pathname === CAPTURE;
    if (opened.current !== waiting || !there) {
      opened.current = waiting;
      router.push({ pathname: CAPTURE, params: { text: waiting.join('\n\n') } } as unknown as Href);
    }
    if (!there) return;
    done.current = waiting;
    resolutionWall?.dropShared(waiting.length);
  }, [waiting, ready, pathname]);
}

/** Keeps the 다짐 outside the app (its widget and the lock screen) as it is inside. Renders nothing. */
export const ResolutionBridge = memo(function ResolutionBridge() {
  const { dayStartHour } = usePersonalPrefs();
  useEffect(() => {
    let stop: (() => void) | undefined;
    let left = false;
    // Until the records are read "none chosen" only means "not known yet".
    dailyReady().then(() => {
      if (left) return;
      publish(dayStartHour);
      const off = subscribeDaily(() => publish(dayStartHour));
      const app = AppState.addEventListener('change', (state) => { if (state === 'active') publish(dayStartHour); });
      stop = () => { off(); app.remove(); };
    }).catch(() => {});
    return () => { left = true; stop?.(); };
  }, [dayStartHour]);
  useSharedText();
  return null;
});
