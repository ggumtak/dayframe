import { type Href, router, useGlobalSearchParams, usePathname, useRootNavigationState } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { useSession } from '@/data/session';
import { dailyReady, dailyResolution, eveningDone, subscribeDaily } from '@/features/insights/daily';
import { resolutionSelection } from '@/features/insights/store';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';

import resolutionWall from '../../../modules/resolution-wall';
import { onAccepted, waitingShares } from './incoming';
import { saveResolution } from './render';
import { EVENING_HOUR, lockText, widgetResolution } from './resolution';
import { nextShares, shareIds, type SharedText } from './shared';

/** The 다짐 published last. */
let seen: string | undefined;

function publish(dayStartHour: number): void {
  if (!claimedAccountId()) return;
  const today = logicalToday(deviceTimeZone(), dayStartHour).toString();
  void saveResolution(widgetResolution(today, dailyResolution, eveningDone)).catch(() => {});
  const current = dailyResolution(today);
  const text = lockText(current, resolutionSelection.get(), seen);
  if (current) seen = current.id;
  if (text !== undefined) void resolutionWall?.show(text, dayStartHour, EVENING_HOUR).catch(() => {});
}

const CAPTURE = '/resolution/capture';

/** Opens the capture screen for what other apps shared to this account. That screen reads and takes it (`incoming.ts`). */
function SharedTexts({ account }: { account: string }) {
  const pathname = usePathname();
  const { shares } = useGlobalSearchParams<{ shares?: string | string[] }>();
  const ready = !!useRootNavigationState()?.key;
  const [waiting, setWaiting] = useState<SharedText[]>([]);
  const sent = useRef(new Set<string>());
  useEffect(() => {
    if (!resolutionWall) return;
    let left = false;
    const look = () => { void waitingShares(account).then((texts) => { if (!left) setWaiting(texts); }).catch(() => {}); };
    look();
    const shared = resolutionWall.addListener('onShared', look);
    const accepted = onAccepted(look);
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'background') sent.current.clear();
      else if (state === 'active') look();
    });
    return () => { left = true; shared.remove(); accepted(); app.remove(); };
  }, [account]);
  useEffect(() => {
    if (!ready || pathname === '/sign-in' || claimedAccountId() !== account) return;
    const there = pathname === CAPTURE;
    const ids = nextShares(waiting, there ? shareIds(shares) : null, sent.current);
    if (!ids.length) return;
    ids.forEach((id) => sent.current.add(id));
    const params = { shares: ids.join(',') };
    if (there) router.setParams(params);
    else router.push({ pathname: CAPTURE, params } as unknown as Href);
  }, [waiting, ready, pathname, shares, account]);
  return null;
}

/** Keeps the 다짐 outside the app (its widget and the lock screen) as it is inside. Renders nothing. */
export const ResolutionBridge = memo(function ResolutionBridge() {
  const { dayStartHour } = usePersonalPrefs();
  const account = useSession().account?.id;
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
  }, [dayStartHour, account]);
  return account ? <SharedTexts key={account} account={account} /> : null;
});
