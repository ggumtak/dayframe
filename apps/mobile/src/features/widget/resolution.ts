import { Temporal } from '@js-temporal/polyfill';

/** From this hour until the day ends the widget asks for the evening's line. */
export const EVENING_HOUR = 21;

/** The 다짐 as the widget keeps it, with enough for the day after: it turns with the app closed. */
export interface WidgetResolution {
  text: string;
  /** The line written the evening before, by the day it is shown on. */
  yesterday: Record<string, string>;
  /** Days whose evening line is written. */
  done: string[];
}

export type ResolutionFace =
  | { kind: 'signedOut' }
  | { kind: 'none' }
  | { kind: 'day'; text: string; yesterday: string | null }
  | { kind: 'evening'; text: string };

export function widgetResolution(
  today: string,
  read: (day: string) => { text: string; yesterday: string | null } | null,
  done: (day: string) => boolean,
): WidgetResolution | null {
  const current = read(today);
  if (!current) return null;
  const tomorrow = Temporal.PlainDate.from(today).add({ days: 1 }).toString();
  const yesterday: Record<string, string> = {};
  if (current.yesterday) yesterday[today] = current.yesterday;
  const next = read(tomorrow)?.yesterday;
  if (next) yesterday[tomorrow] = next;
  return { text: current.text, yesterday, done: done(today) ? [today] : [] };
}

/** What the widget shows on `day`, the app's own day, with the clock at `hour`. */
export function resolutionFace(
  { signedIn, resolution }: { signedIn: boolean; resolution?: WidgetResolution | null },
  day: string, hour: number, dayStartHour: number,
): ResolutionFace {
  if (!signedIn) return { kind: 'signedOut' };
  if (!resolution?.text) return { kind: 'none' };
  const evening = hour >= EVENING_HOUR || hour < dayStartHour;
  if (evening && !resolution.done?.includes(day)) return { kind: 'evening', text: resolution.text };
  return { kind: 'day', text: resolution.text, yesterday: resolution.yesterday?.[day] ?? null };
}
