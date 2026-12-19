// Keys are already calendar dates in the owner's zone. UTC is just a way to do
// Gregorian date arithmetic without the host's time zone or daylight-saving hours.
export function parseRecordDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(value);
  // Date normalizes e.g. February 30. Require the exact same date back.
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value ? day : null;
}

// Sunday starts a new review week. Accept Sunday as 7 (Temporal) or 0 (Date).
export function daysUntilSaturday(weekday: number): number {
  return 6 - (weekday % 7);
}

export function reviewSaturdayKey(day: Date): string {
  const end = new Date(day.getTime());
  end.setUTCDate(end.getUTCDate() + daysUntilSaturday(end.getUTCDay()));
  return end.toISOString().split('T')[0];
}
