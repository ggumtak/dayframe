import type { TimeFormat } from '../settings/prefs.ts';

const PREFIX_PERIOD = /^(오전|오후|아침|새벽|낮|저녁|밤|am|pm)\s*(.+)$/i;
const SUFFIX_PERIOD = /^(.+?)\s*(오전|오후|am|pm)$/i;
const COMPACT_DIGITS = /^(\d{3,4})$/;
const CLOCK_BODY = /^(\d{1,2})(?::(\d{1,2})?|\s*시(?:\s*(?:(\d{1,2})\s*분?|(반)))?)?$/;

/**
 * Reads a typed clock time as minutes after midnight, or null when it is not one. Accepts 24-hour ("17:30",
 * "1730", "930", "9"), named times ("정오", "자정", "noon", "midnight"), prefix Korean/AM/PM ("오후 5:30",
 * "오후 5시 반", "저녁 7시", "낮 12시", "새벽 2시", "아침 8시", "오전 12시"), and suffix ("5:30 오후",
 * "5시 오후", "5:30pm", "5pm") forms.
 */
export function parseTimeInput(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (trimmed === '정오' || lower === 'noon') return 12 * 60;
  if (trimmed === '자정' || lower === 'midnight') return 0;

  const prefix = PREFIX_PERIOD.exec(trimmed);
  const suffix = !prefix ? SUFFIX_PERIOD.exec(trimmed) : null;
  const period = (prefix?.[1] ?? suffix?.[2])?.toLowerCase();
  const body = (prefix?.[2] ?? suffix?.[1] ?? trimmed).trim();

  let hour: number;
  let minute: number;
  const digits = COMPACT_DIGITS.exec(body);
  if (digits) {
    hour = Number(digits[1].slice(0, -2));
    minute = Number(digits[1].slice(-2));
  } else {
    const match = CLOCK_BODY.exec(body);
    if (!match) return null;
    hour = Number(match[1]);
    minute = match[4] ? 30 : Number(match[2] ?? match[3] ?? 0);
  }

  if (minute > 59) return null;
  if (period) {
    if (hour < 1 || hour > 12) return null;
    if (period === 'am' || period === '오전' || period === '아침' || period === '새벽') {
      hour %= 12;
    } else if (period === 'pm' || period === '오후' || period === '저녁') {
      hour = (hour % 12) + 12;
    } else if (period === '낮') {
      hour = hour >= 11 ? hour : hour + 12;
    } else if (period === '밤') {
      hour = hour === 12 ? 0 : hour >= 6 ? hour + 12 : hour;
    }
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + minute;
}

/**
 * A time typed over one already chosen. In 12-hour mode a bare "3:30" keeps the 오후 of the time on screen, as quick add
 * reads it. A leading zero, an hour above 11, a named time or a typed 오전/오후 says for itself which half it means.
 */
export function parseTypedTime(text: string, chosen: number | null, timeFormat: TimeFormat): number | null {
  const typed = parseTimeInput(text);
  const bare = /^[1-9]/.test(text.trim()) && !SUFFIX_PERIOD.test(text.trim());
  return typed !== null && bare && typed < 12 * 60 && timeFormat === '12h' && chosen !== null && chosen >= 12 * 60
    ? typed + 12 * 60 : typed;
}

/** Formats minutes after midnight for the time entry field ("HH:MM" by default, or "오전/오후 H:MM" in 12h mode). */
export function timeInputText(minutes: number, timeFormat: TimeFormat = '24h'): string {
  const safe = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(safe / 60);
  const minute = safe % 60;
  const mm = String(minute).padStart(2, '0');
  if (timeFormat === '12h') {
    const period = hour < 12 ? '오전' : '오후';
    return `${period} ${hour % 12 || 12}:${mm}`;
  }
  return String(hour).padStart(2, '0') + ':' + mm;
}
