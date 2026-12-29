import { Temporal } from '@js-temporal/polyfill';

/** From this hour until the day ends the widget asks for the evening's line. */
export const EVENING_HOUR = 21;

/** The 다짐 as the widget keeps it, with enough for the days around: it turns with the app closed, and back with the phone's zone. */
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

export const RESOLUTION_SIGNED_OUT = '앱에서 로그인하면 다짐이 보여요.';

/** Never empty: without one Android keeps reading out the last, which may be a sentence of an account that has left. */
export function resolutionLabel(face: ResolutionFace): string {
  if (face.kind === 'signedOut') return RESOLUTION_SIGNED_OUT;
  if (face.kind === 'none') return '아직 고른 다짐이 없어요. 눌러서 고를 수 있어요.';
  return face.kind === 'evening' ? '오늘, 이 말이 필요했던 순간은? 한 줄 적기' : face.text + ', 앱에서 다짐 보기';
}

export function widgetResolution(
  today: string,
  read: (day: string) => { text: string; yesterday: string | null } | null,
  done: (day: string) => boolean,
): WidgetResolution | null {
  const current = read(today);
  if (!current) return null;
  const days = [-1, 0, 1].map((by) => Temporal.PlainDate.from(today).add({ days: by }).toString());
  const yesterday: Record<string, string> = {};
  for (const day of days) {
    const line = read(day)?.yesterday;
    if (line) yesterday[day] = line;
  }
  return { text: current.text, yesterday, done: days.filter(done) };
}

/**
 * What the lock screen is to say. Null once the owner took it back: 표시 해제, or the 다짐 seen here last (`seen`) was
 * deleted. Undefined while that is not certain, such as a choice from another device whose words are still on their way.
 */
export function lockText(
  current: { text: string } | null, choice: { id: string | null } | null, seen: string | undefined,
): string | null | undefined {
  if (current) return current.text;
  return choice && (choice.id === null || choice.id === seen) ? null : undefined;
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
