import { useMinute } from '@/lib/clock';
import { deviceTimeZone, logicalToday, Temporal } from '@/lib/dates';

import type { ResolutionSelection } from './model';
import { insights, resolutionLines, resolutionSelection } from './store';

export function useResolutionsReady(): boolean {
  return [insights.useHydrated(), resolutionSelection.useHydrated(), resolutionLines.useHydrated()].every(Boolean);
}

const EVENING_HOUR = 18;
/** The evening of the day that is still going, past midnight too. */
export function useEvening(dayStartHour: number): boolean {
  useMinute();
  const { hour } = Temporal.Now.zonedDateTimeISO(deviceTimeZone());
  return hour >= EVENING_HOUR || hour < dayStartHour;
}

/** 한 주 더 or another 다짐 writes a new `at`: that is how 이번 주의 말 is done for this Sunday on every device. */
export function chosenOn(selection: ResolutionSelection, day: string, dayStartHour: number): boolean {
  return logicalToday(deviceTimeZone(), dayStartHour, Temporal.Instant.from(selection.at)).toString() === day;
}
