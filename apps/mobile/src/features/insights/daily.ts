import { dayLines, lineText } from '../../../../../packages/shared/resolutionLines';
import { parseRecordDate } from '../../../../../packages/shared/recordDate';

import { activeResolution } from './model';
import { insights, resolutionLines, resolutionSelection } from './store';

/** What stands beside the day's 다짐 anywhere: on 할 일, a widget or the lock screen. Reads memory only. */
export interface DailyResolution { id: string; text: string; yesterday: string | null }

export function dayBefore(day: string): string {
  const date = parseRecordDate(day);
  if (!date) return '';
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/** `day`: local YYYY-MM-DD. Null while no 다짐 is chosen. Yesterday's line is there only when it was about this 다짐. */
export function dailyResolution(day: string): DailyResolution | null {
  const item = activeResolution(insights.get(), resolutionSelection.get());
  if (!item) return null;
  const line = dayLines(resolutionLines.get()[dayBefore(day)]).find(row => row.resolutionId === item.id);
  return { id: item.id, text: item.text, yesterday: line ? lineText(line) : null };
}

const chosen = () => !!activeResolution(insights.get(), resolutionSelection.get());

/** The lines, years of them after a while, are read only once a 다짐 is chosen. */
export function subscribeDaily(listener: () => void): () => void {
  let offLines: (() => void) | undefined;
  const changed = () => {
    if (!offLines && chosen()) offLines = resolutionLines.subscribe(listener);
    listener();
  };
  const off = [insights, resolutionSelection].map(store => store.subscribe(changed));
  if (chosen()) offLines = resolutionLines.subscribe(listener);
  return () => { off.forEach(stop => stop()); offLines?.(); };
}

/** For a caller that may run before the records are read. Rejects when one can't be read. */
export async function dailyReady(): Promise<void> {
  await Promise.all([insights.getWhenReady(), resolutionSelection.getWhenReady()]);
  if (chosen()) await resolutionLines.getWhenReady();
}

export const eveningDone = (day: string): boolean => dayLines(resolutionLines.get()[day]).length > 0;
