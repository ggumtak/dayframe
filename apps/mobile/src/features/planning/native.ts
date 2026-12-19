import { Temporal } from '@js-temporal/polyfill';

import { nativePlanning, type NativePlanning } from '../../../modules/focus-app-guard/planning.ts';
import { deviceTimeZone } from '../../lib/dates.ts';
import { onPreferenceChange } from '../settings/accountPreferences.ts';
import { getPersonalPrefs } from '../settings/prefsStore.ts';
import { accessPlanning, planningSnapshot } from '../sync/storage.ts';

import { bootChannel, bootMessage, bootTitle, planningReviewRuleName } from './copy.ts';
import { planningEvidence, publishPlanningDevice, type PlanningEvidence } from './coordination.ts';
import {
  defaultPlanning, planningDay, planningDayKey, planningSettings, planningWindow, readPlanningDay,
  recordPlanningDay, type PlanningDay,
} from './state.ts';

export type PlanningConsent = 'boot' | 'quiet' | 'removeBoot' | 'removeQuiet';
export type PlanningOutcome = PlanningDay['status'] | 'release';
const statuses = ['OFF', 'OUTSIDE_WINDOW', 'RELEASED', 'WAITING', 'ACTIVE', 'NO_ACCESS', 'NO_ALARM',
  'RULE_UNAVAILABLE', 'RELEASE_PENDING'] as const;

export type PlanningDevice = {
  status: typeof statuses[number];
  quietSupported: boolean;
  policyAccess: boolean;
  exactAlarms: boolean;
  overlay: boolean;
  bootEnrolled: boolean;
  quietEnrolled: boolean;
};

// Serialize across account switches and concurrent edits. The sync disk queue never waits on this one.
let queue: Promise<unknown> = Promise.resolve();
function ordered<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

function today(hour: number, cutoff = defaultPlanning.cutoffMinutes) {
  return planningWindow(Temporal.Now.zonedDateTimeISO(deviceTimeZone()), hour, cutoff).date;
}

// A native write-ahead outcome survives process death between releasing DND and committing
// the account page. Only acknowledge the exact entries that made it through the disk queue.
async function apply(owner: string, mod: NativePlanning, raw: string, local?: PlanningDay): Promise<PlanningDevice> {
  const { pending, ...device } = JSON.parse(raw);
  if (!statuses.includes(device.status) || !pending || typeof pending !== 'object' || Array.isArray(pending) ||
    ['quietSupported', 'policyAccess', 'exactAlarms', 'overlay', 'bootEnrolled', 'quietEnrolled']
      .some(k => typeof device[k] !== 'boolean')) throw new Error('Invalid planning snapshot');
  const entries = Object.entries(pending).map(([date, value]) => readPlanningDay(planningDayKey(date), value));
  if (local || entries.length) {
    await accessPlanning(owner, book => {
      const recovered = entries.reduce(recordPlanningDay, book);
      return local ? recordPlanningDay(recovered, local) : recovered;
    });
    if (entries.length) await mod.acknowledge(owner, JSON.stringify(pending));
  }
  return device;
}

/**
 * Pass consent only for an explicit on-device action. A restored/synced setting cannot enroll a new phone.
 * `evidence` defaults to what the account's PlanningBridge published, so every caller sends the same
 * `settled`. Unknown evidence (bindings or a bound habit's history still loading) never requests a start.
 */
export function syncPlanning(owner: string, consent?: PlanningConsent, opened = false,
  evidence?: PlanningEvidence): Promise<PlanningDevice | null> {
  return ordered(async () => {
    const mod = nativePlanning();
    if (!mod) {
      publishPlanningDevice(owner, null);
      return null;
    }
    const book = planningSnapshot(owner) === null ? null : await accessPlanning(owner);
    if (consent && !book) throw new Error('Planning unavailable');
    const { enabled, openOnBoot, quietUntilDone, cutoffMinutes } = book ? planningSettings(book) : defaultPlanning;
    const hour = getPersonalPrefs().dayStartHour;
    const date = today(hour, cutoffMinutes);
    const day = !!book && !!planningDay(book, date);
    const proof = day ? undefined : evidence?.date === date ? evidence : planningEvidence(owner, date);
    // Only a planning day or a terminal morning log settles: it suppresses the rule through that date.
    const settled = day || !!proof?.settled;
    const known = day || !proof || proof.known;
    const raw = await mod.sync(JSON.stringify({
      owner, consent, enabled, openOnBoot, quietUntilDone, cutoffMinutes, hour, date,
      settled, requestStart: (opened || consent === 'quiet') && enabled && quietUntilDone && !settled && known,
      bootChannel, bootTitle, bootMessage, ruleName: planningReviewRuleName,
    }));
    const device = await apply(owner, mod, raw);
    publishPlanningDevice(owner, device);
    return device;
  });
}

/** A local edit or preference sync can move the day boundary without changing a planning page. */
export function watchPlanningClock(owner: string) {
  let hour = getPersonalPrefs().dayStartHour;
  return onPreferenceChange(() => {
    const next = getPersonalPrefs().dayStartHour;
    if (next === hour) return;
    hour = next;
    void syncPlanning(owner).catch(() => {});
  });
}

/** One entry point for completion, skip, and the device-only safety escape. No network call. */
export function finishPlanning(owner: string, date: string, outcome: PlanningOutcome): Promise<PlanningDevice | null> {
  return ordered(async () => {
    if (outcome !== 'release') await accessPlanning(owner);
    if (!owner || today(getPersonalPrefs().dayStartHour) !== date) throw new Error('Planning date changed');
    const at = new Date().toISOString();
    const local: PlanningDay | undefined = outcome === 'release' ? undefined : { version: 1, date, status: outcome, at };
    const mod = nativePlanning();
    if (mod) {
      const device = await apply(owner, mod, await mod.finish(owner, date, outcome, at), local);
      publishPlanningDevice(owner, device);
      return device;
    }
    if (local) await accessPlanning(owner, book => recordPlanningDay(book, local));
    return null;
  });
}

export function detachPlanning(owner: string, erase = false) {
  publishPlanningDevice(owner, undefined);
  return ordered(async () => {
    await nativePlanning()?.detach(owner, erase);
    publishPlanningDevice(owner, undefined);
  });
}
