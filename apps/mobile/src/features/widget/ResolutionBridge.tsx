import { type Href, router } from 'expo-router';
import { memo, useEffect } from 'react';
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

/** Opens what other apps shared. What came while signed out waited here, and opens together: the screen takes one text at a time. */
function openShared(): void {
  const texts: string[] = [];
  for (let text = resolutionWall?.takeShared(); text; text = resolutionWall?.takeShared()) texts.push(text);
  if (texts.length) router.push({ pathname: '/resolution/capture', params: { text: texts.join('\n\n') } } as unknown as Href);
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
  useEffect(() => {
    openShared();
    const shared = resolutionWall?.addListener('onShared', openShared);
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') openShared(); });
    return () => { shared?.remove(); app.remove(); };
  }, []);
  return null;
});
