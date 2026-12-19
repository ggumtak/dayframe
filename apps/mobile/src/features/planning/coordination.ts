// Account-scoped planning coordination with no native or React Native import, so the banner and Today can
// read it without loading the native bridge at startup.

export type PlanningEvidence = {
  date: string;
  /** Settled by a planning day or an authoritative terminal morning log. */
  settled: boolean;
  /** False while the bound morning habit's history (or the bindings themselves) are still loading. */
  known: boolean;
  /** How a terminal morning habit log settled it, when there is no planning day yet. */
  outcome?: 'done' | 'skipped';
};

let source: { owner: string; evidence: PlanningEvidence } | undefined;

/** Published by the single PlanningBridge. Every caller of `syncPlanning` resolves the same evidence. */
export function setPlanningEvidence(owner: string, evidence: PlanningEvidence | undefined) {
  if (!evidence) {
    if (source?.owner === owner) source = undefined;
    return;
  }
  source = { owner, evidence };
}

/** Undefined when no coordinator runs for this account (the 3.6.0 planning-day rule applies). */
export function planningEvidence(owner: string, date: string): PlanningEvidence | undefined {
  if (!source || source.owner !== owner) return;
  return source.evidence.date === date ? source.evidence : { date, settled: false, known: false };
}

/** An app opening that saw no usable evidence for its own logical day, waiting for exactly one retry. */
export type PlanningOpening = { owner: string; date: string };

/**
 * `today` is the logical day of the opening itself, never the evidence's: after a warm resume across the day
 * boundary the last published evidence is yesterday's, and its `known` says nothing about today.
 */
export function openingFor(owner: string, today: string, latest: PlanningEvidence | undefined): PlanningOpening | null {
  return latest?.known && latest.date === today ? null : { owner, date: today };
}

/** 'wait' keeps the opening until evidence for that same day is known; 'retry' and 'drop' consume it. */
export function openingStep(opening: PlanningOpening | null, owner: string, evidence: PlanningEvidence):
  'none' | 'wait' | 'retry' | 'drop' {
  if (!opening) return 'none';
  if (opening.owner !== owner) return 'drop';
  if (evidence.date !== opening.date) return evidence.date > opening.date ? 'drop' : 'wait';
  return evidence.known ? 'retry' : 'wait';
}

// The last device snapshot from the native bridge, for the banner and the planning screens.
// Undefined: not asked yet. Null: no compatible native module (web, an older APK).
export type DeviceSnapshot<Device> = { owner: string; device: Device | null } | undefined;
let device: DeviceSnapshot<unknown>;
const listeners = new Set<() => void>();

export function publishPlanningDevice<Device>(owner: string, next: Device | null | undefined) {
  const value = next === undefined ? undefined : { owner, device: next };
  if (value === undefined && device?.owner !== owner) return;
  // Every foreground sync returns a fresh object. Only an actual change wakes the banner.
  if (value && device?.owner === owner && JSON.stringify(device.device) === JSON.stringify(value.device)) return;
  device = value;
  listeners.forEach(fn => fn());
}

export function subscribePlanningDevice(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function planningDeviceSnapshot<Device>(owner: string): Device | null | undefined {
  return device?.owner === owner ? device.device as Device | null : undefined;
}
