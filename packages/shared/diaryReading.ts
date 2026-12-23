// How the diary is handed to an AI: one boundary, one note, one rendering, used by the file, 에일리 and MCP.
// Runs in the app and the edge function. Only the 관찰일기 map is accepted here: 우정잉 일기 has its own type and store.
import type { DiaryEntry, DiaryMap } from './diary.ts';
import { parseRecordDate } from './recordDate.ts';

/** The owner's first 관찰일기 day. Used until she picks another date or clears it. */
export const DEFAULT_DIARY_START = '2026-12-20';
export const diaryStartPreference = 'dayframe-diary-observed-from';
const startField = 'df1_diary_observed_from';

/** A real date, or '' when the owner cleared it. Absent and unreadable values mean the default. */
export function readDiaryStart(stored: unknown): string {
  return stored === '' || parseRecordDate(stored) ? stored as string : DEFAULT_DIARY_START;
}

/** The same value from the account metadata, where each preference is `<counter>:<nonce>|value`. */
export function accountDiaryStart(metadata: Record<string, unknown> | undefined): string {
  const field = metadata?.[startField];
  const match = typeof field === 'string' ? /^[0-9a-f]{8}:[0-9a-f]{8}\|(.*)$/s.exec(field) : null;
  return readDiaryStart(match?.[1]);
}

export type DiaryKind = 'observation' | 'earlier' | 'unset';

/** Which notebook a date belongs to. Never stored on an entry. */
export function diaryKind(date: string, start: string): DiaryKind {
  if (!start) return 'unset';
  return date >= start ? 'observation' : 'earlier';
}

export function recordWeekday(date: string): string {
  return '일월화수목금토'[parseRecordDate(date)?.getUTCDay() ?? 0];
}

export interface ReadingDay {
  date: string;
  kind: DiaryKind;
  /** The day's own words, unchanged, then any different text kept from another device under its heading. */
  text: string;
  /** Length of the diary text alone, without headings. */
  chars: number;
  other: boolean;
}

const OTHER_HEADING = '[이 날짜의 다른 기록]';

/** One day as an AI reads it, or null when nothing is written. */
export function readingDay(date: string, entry: Pick<DiaryEntry, 'content' | 'otherTexts'>, start: string): ReadingDay | null {
  const main = entry.content.trim() ? entry.content : '';
  const kept = main ? [main] : [];
  for (const text of entry.otherTexts ?? []) {
    const words = text.trim();
    if (words && !kept.some(seen => seen.includes(words))) kept.push(text);
  }
  if (!kept.length) return null;
  const others = main ? kept.slice(1) : kept;
  return {
    date, kind: diaryKind(date, start), other: others.length > 0,
    text: [...(main ? [main] : []), ...others.map(text => OTHER_HEADING + '\n' + text)].join('\n\n'),
    chars: kept.reduce((sum, text) => sum + text.length, 0),
  };
}

/** Written days between two inclusive dates, oldest first. */
export function readingDays(map: DiaryMap, start: string, from = '', to = '9999-12-31'): ReadingDay[] {
  return Object.keys(map).filter(date => date >= from && date <= to).sort()
    .flatMap(date => readingDay(date, map[date], start) ?? []);
}

/** Dates whose stored row is not a diary entry. A blank or deleted day is not one of them. */
export function unreadableDays(stored: unknown): string[] {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return [];
  return Object.entries(stored).filter(([date, row]) => parseRecordDate(date) && row !== null && typeof row?.content !== 'string')
    .map(([date]) => date).sort();
}

// Lines 하루 돌아보기 puts in the diary for the owner. Keep in step with features/diary/dayReview.ts (tested there).
const APP_LINE = /^(?:• (?:완료|습관|집중) · |Q\. |내가 잘한 일은|고마웠던 건|다음에 해 볼 작은 일은)/m;
export const hasAppLines = (text: string) => APP_LINE.test(text);

const APP_LINE_NOTE = "- '• 완료/습관/집중'은 불러온 기록, 'Q.'는 앱 질문이에요. '내가 잘한 일은·고마웠던 건·다음에 해 볼 작은 일은'은 앞 문구만 앱이 넣었고 뒤는 제가 쓴 말이에요.";

const unreadableNote = (dates: readonly string[]) => dates.length
  ? [`- 안 쓴 날이 아니라 앱이 읽지 못해서 빠진 날도 있어요: ${dates.slice(0, 20).join(', ')}${dates.length > 20 ? ` 외 ${dates.length - 20}일` : ''}`] : [];

type Scope = 'both' | DiaryKind;
function scopeOf(kinds: readonly DiaryKind[]): Scope {
  if (!kinds.length || kinds.includes('unset')) return 'unset';
  const [first] = kinds;
  return kinds.every(kind => kind === first) ? first : 'both';
}

const changesAtNight = (hour: number) => Number.isInteger(hour) && hour >= 1 && hour <= 5;

function fileNote(days: readonly ReadingDay[], start: string, dayStartHour: number, unreadable: readonly string[]): string[] {
  const scope: Record<Scope, string> = {
    both: `- 관찰일기는 ${start}부터예요. 그 앞의 '지난 일기'는 관찰 기록으로 보지 말아 주세요.`,
    observation: `- 관찰일기는 ${start}부터 시작했고, 여기엔 관찰일기만 들어 있어요.`,
    earlier: `- 관찰일기는 ${start}부터 시작했고, 여기엔 그전 '지난 일기'만 들어 있어요. 관찰 기록처럼 보지 말고 그때 기록으로 편하게 읽어 주세요.`,
    unset: "- 관찰일기를 언제부터 시작했는지는 아직 정하지 않았어요. 앞쪽은 '지난 일기'일 수 있으니, 이야기 시작하기 전에 어느 날짜부터 관찰일기로 볼지 먼저 물어봐 주세요.",
  };
  return [
    `제 일기 기록이에요. (${days[0].date} ~ ${days[days.length - 1].date})`,
    '요즘 어떤 감정을 느낄 때 어떤 행동을 하는지 알아가고 있어요. 아래 몇 가지만 맞춰 같이 읽어 주세요.',
    '',
    scope[scopeOf(days.map(day => day.kind))],
    '- 먼저 실제로 읽은 기간과 맨 끝 표시를 확인했는지 알려 주세요. 빠진 날은 감정이 없었던 게 아니라 안 쓴 날이에요.',
    ...unreadableNote(unreadable),
    '- 한 번에 다 정리하지 말고 한 부분씩 나눠 이야기해 주세요.',
    '- 패턴을 말할 땐 날짜를 꼭 적고, 제가 쓴 말과 추측을 구분해 주세요. 달랐던 날도 함께 짚어 주세요.',
    '- 진단하듯 단정 짓지 말고 물어보면서 같이 확인해 주세요.',
    ...(changesAtNight(dayStartHour)
      ? [`- 제 하루는 새벽 ${dayStartHour}시에 바뀌어서, 자정부터 ${dayStartHour}시 전 시각은 그 날짜의 늦은 밤 기록이에요.`] : []),
    ...(days.some(day => hasAppLines(day.text)) ? [APP_LINE_NOTE] : []),
    ...(days.some(day => day.other)
      ? ['- [이 날짜의 다른 기록]은 두 기기에서 같이 쓰거나 에일리가 바꿔 쓰면서 따로 남은 글이에요. 본문과 겹치는 내용은 중복해 보지 말아 주세요.'] : []),
    '- 승인해 넣은 AI 문장이 표시 없이 섞여 있을 수 있어요. 짐작해 거르지 말고, 중요한 대목인데 헷갈리면 직접 썼는지 물어봐 주세요.',
    '- 노트 사진을 함께 올렸다면 먼저 옮겨 적고, 사진마다 날짜와 헷갈리는 글자를 확인해 주세요. 확인 뒤엔 앱에 바로 붙여 넣을 날짜별 텍스트로 정리해 주세요.',
    "- 대화를 마칠 때는 제가 맞다고 한 내용만 짧은 문장 몇 개로 정리해 주세요. '깨달음'에 옮겨 두려고요.",
  ];
}

/** One run of days under a heading. Another notebook can become another part later. */
interface Part { marker: string | null; entries: readonly ReadingDay[] }

function diaryParts(days: readonly ReadingDay[], start: string): Part[] {
  const markers: Record<DiaryKind, string | null> = {
    earlier: `========== 지난 일기 (${start} 전) ==========`,
    observation: `========== 관찰일기 (${start}부터) ==========`,
    unset: null,
  };
  return (['earlier', 'observation', 'unset'] as const)
    .map(kind => ({ marker: markers[kind], entries: days.filter(day => day.kind === kind) }))
    .filter(part => part.entries.length);
}

export interface DiaryFile { text: string; lastLine: string; first: string; last: string }

/**
 * The whole text for a pasted message or a saved file. `days` is oldest first, never empty.
 * `unreadable` are the days of the same range that could not be read.
 */
export function buildDiaryFile(
  days: readonly ReadingDay[], start: string, dayStartHour: number, unreadable: readonly string[] = [],
): DiaryFile {
  const first = days[0].date, last = days[days.length - 1].date;
  const lastLine = `========== 기록 끝 (${first} ~ ${last}, 총 ${days.length}일) · 맨 위 안내대로 읽어 주세요 ==========`;
  const lines = [...fileNote(days, start, dayStartHour, unreadable), '', '====================', ''];
  for (const { marker, entries } of diaryParts(days, start)) {
    if (marker) lines.push(marker, '');
    for (const { date, text } of entries) lines.push(`=== ${date} (${recordWeekday(date)}) ===`, text, '');
  }
  lines.push(lastLine);
  return { text: lines.join('\n'), lastLine, first, last };
}

export interface RuleFacts {
  start: string; dayStartHour: number; kinds: readonly DiaryKind[];
  appLines: boolean; other: boolean;
  /** False on later pages: only the lines about what that page holds are repeated. */
  opening?: boolean;
  unreadable?: readonly string[];
}

/** The short rules sent beside structured entries (에일리 and MCP). */
export function readingRules({ start, dayStartHour, kinds, appLines, other, opening = true, unreadable = [] }: RuleFacts): string {
  const scope: Record<Scope, string> = {
    both: `- 관찰일기는 ${start}부터이고, 그 앞의 '지난 일기'는 관찰 기록으로 보지 말아 주세요.`,
    observation: `- ${start}부터 시작한 관찰일기예요.`,
    earlier: `- 관찰일기는 ${start}부터이고, 여기엔 그전 '지난 일기'만 있어요. 그때 기록으로 편하게 봐 주세요.`,
    unset: "- 관찰일기 시작일은 아직 정하지 않았어요. 앞쪽은 '지난 일기'일 수 있으니 먼저 물어봐 주세요.",
  };
  return [
    ...(opening ? [
      scope[scopeOf(kinds)],
      '- 요즘 감정과 행동의 연결을 알아가고 있어요. 실제로 확인한 날짜 범위를 먼저 알려 주고, 빠진 날은 안 쓴 날로 봐 주세요.',
      '- 한 부분씩, 날짜를 적고 쓴 말과 추측을 구분해 주세요. 달랐던 날도 함께 짚되 진단하듯 단정 짓지 말고 물어봐 주세요.',
      "- 표시 없는 승인 AI 문장이 섞여 있을 수 있으니 중요한 대목이 헷갈리면 물어봐 주세요. 대화를 마칠 땐 '깨달음'에 옮길 수 있게 제가 맞다고 한 내용만 짧게 정리해 주세요.",
      ...(changesAtNight(dayStartHour)
        ? [`- 하루가 새벽 ${dayStartHour}시에 바뀌어, 자정~${dayStartHour}시 전 시각은 그 날짜의 늦은 밤이에요.`] : []),
    ] : []),
    ...unreadableNote(unreadable),
    ...(appLines ? [APP_LINE_NOTE] : []),
    ...(other ? ["- '이 날짜의 다른 기록'은 두 기기에서 같이 쓰거나 에일리가 바꿔 쓰면서 따로 남은 글이니 본문과 겹치는 내용은 중복해 보지 말아 주세요."] : []),
  ].join('\n');
}

export const splitsPair = (text: string, at: number) =>
  at > 0 && at < text.length && /[\uD800-\uDBFF]/.test(text[at - 1]) && /[\uDC00-\uDFFF]/.test(text[at]);

/** The end of a piece of `text` from `start`, at most `size` long: after a line break if one is near, never inside a character. */
export function pieceEnd(text: string, start: number, size: number): number {
  if (text.length - start <= size) return text.length;
  const limit = start + size;
  const line = text.lastIndexOf('\n', limit - 1) + 1;
  if (line > start + size / 2) return line;
  return splitsPair(text, limit) && limit - 1 > start ? limit - 1 : limit;
}

/** The start of the last `size` characters, never inside a character. */
export function tailStart(text: string, size: number): number {
  const at = Math.max(0, text.length - size);
  return splitsPair(text, at) ? at + 1 : at;
}
