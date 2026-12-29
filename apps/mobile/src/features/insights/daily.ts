// STAND-IN for the wallpaper and widget branch only: the real file comes with the 다짐 screens and replaces this one at merge.
import { activeResolution } from './model';
import { insights, resolutionSelection } from './store';

export interface DailyResolution { id: string; text: string; yesterday: string | null }

export function dailyResolution(_day: string): DailyResolution | null {
  const item = activeResolution(insights.get(), resolutionSelection.get());
  return item ? { id: item.id, text: item.text, yesterday: null } : null;
}

export function subscribeDaily(listener: () => void): () => void {
  const off = [insights.subscribe(listener), resolutionSelection.subscribe(listener)];
  return () => off.forEach((stop) => stop());
}

export async function dailyReady(): Promise<void> {
  await Promise.all([insights.getWhenReady(), resolutionSelection.getWhenReady()]);
}

export const eveningDone = (_day: string): boolean => false;
