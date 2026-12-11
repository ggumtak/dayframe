import { Temporal } from "@js-temporal/polyfill";
import type { ParsedTask, ParseTaskInput, Priority, RecurrenceMode } from "../../../packages/shared/types.ts";
import { instantOn, InvalidSchedule, type Frequency, type Weekday } from "./schedule.ts";

export type TaskTokenKind = "project" | "tag" | "priority" | "recurrence" | "date" | "time" | "duration";
/** A recognized quick-entry token. Offsets are UTF-16 indexes into `TaskAnalysis.text`. */
export interface TaskToken { kind: TaskTokenKind; start: number; end: number; text: string }
export interface TaskAnalysis { task: ParsedTask; text: string; tokens: TaskToken[] }

const englishDays: Record<string, Weekday> = {
  mon: "MO", tue: "TU", wed: "WE", thu: "TH", fri: "FR", sat: "SA", sun: "SU",
};
const koreanDays: Record<string, Weekday> = { 월: "MO", 화: "TU", 수: "WE", 목: "TH", 금: "FR", 토: "SA", 일: "SU" };
const week = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const workdays: Weekday[] = ["MO", "TU", "WE", "TH", "FR"];
const weekend: Weekday[] = ["SA", "SU"];
const enDay = "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const koDay = "[월화수목금토일](?:요일)?";
const koListSep = "(?:\\s*[,/·]\\s*|\\s+(?:및\\s+)?|(?=[월화수목금토일]))";
const koList = "(?:" + koDay + ")(?:" + koListSep + koDay + ")*";
// Without "매주"/"격주", a single bare character like "월마다" or "일마다" means month/day, not Monday/Sunday.
const koEveryDayList = "(?:" + koDay + "(?:" + koListSep + koDay + ")+|[월화수목금토일]요일)";
const enList = enDay + "(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s+)" + enDay + ")*";
const koPeriod = "오전|오후|아침|저녁|밤|새벽|낮";
const left = "(?<![\\p{L}\\p{N}_])";
const right = "(?![\\p{L}\\p{N}_])";
const koRight = "(?=$|\\s|[,.!?]|(?:" + koPeriod + ")\\s*\\d|\\d{1,2}(?:[:시]))";

const morningWords = /아침|새벽|기상|출근|모닝|morning|breakfast/iu;
const eveningWords = /저녁|밤|야간|퇴근|회식|야식|evening|night|dinner/iu;
const frequencies: Record<string, Frequency> = {
  d: "DAILY", w: "WEEKLY", m: "MONTHLY", y: "YEARLY",
  일: "DAILY", 주: "WEEKLY", 개: "MONTHLY", 년: "YEARLY", 달: "MONTHLY", 월: "MONTHLY", 해: "YEARLY",
};

function weekday(word: string): Weekday {
  return koreanDays[word[0]] ?? englishDays[word.toLowerCase().slice(0, 3)];
}

/**
 * Parses quick entry and reports where each recognized token sits in the NFC-normalized text.
 * `draft` accepts an entry that has no title yet, so a field can mark "오늘 7시" before the title is typed.
 */
export function analyzeTask(input: ParseTaskInput, options: {
  draft?: boolean;
  /** Calendar day selected in the editor. Explicit dates and relative offsets still win. */
  shownDate?: string;
  /** Text ranges the user chose to keep in the title. Offsets refer to the NFC input. */
  literalTokens?: readonly Pick<TaskToken, "text" | "start" | "end">[];
} = {}): TaskAnalysis {
  const now = input.now ? Temporal.Instant.from(input.now) : Temporal.Now.instant();
  const localNow = now.toZonedDateTimeISO(input.timezone);
  const today = localNow.toPlainDate();
  const text = input.text.normalize("NFC");
  const tokens: TaskToken[] = [];
  // Recognized tokens are blanked in place so later offsets still index the original text.
  let remaining = text;
  const literals = options.literalTokens?.filter(({ start, end, text: word }) =>
    start >= 0 && end <= text.length && end > start && text.slice(start, end) === word);
  // Keep offsets stable through recognition, including the smaller words inside a compound date.
  for (const { start, end } of literals ?? []) {
    remaining = remaining.slice(0, start) + "X".repeat(end - start) + remaining.slice(end);
  }
  function consume(pattern: RegExp, kind: TaskTokenKind, handle: (...groups: Array<string | undefined>) => void, boundary = false) {
    remaining = remaining.replace(pattern, (...args: unknown[]) => {
      const match = args[0] as string;
      const offset = args[args.length - 2] as number;
      const groups = args.slice(1, -2) as Array<string | undefined>;
      const skip = boundary ? (groups[0] ?? "").length : 0;
      handle(...(boundary ? groups.slice(1) : groups));
      tokens.push({ kind, start: offset + skip, end: offset + match.length, text: match.slice(skip) });
      return match.slice(0, skip) + " ".repeat(match.length - skip);
    });
  }

  let project: string | null = null;
  let priority: Priority = 4;
  const tags: string[] = [];
  let taggedPriority = false;
  for (const type of ["#", "@"] as const) {
    consume(new RegExp("(^|\\s)" + type + '(?:"([^"\\r\\n]+)"|([\\p{L}\\p{N}_][\\p{L}\\p{M}\\p{N}_-]*))', "gu"),
      type === "#" ? "project" : "tag", (quoted, bare) => {
        const name = (quoted ?? bare ?? "").trim();
        if (!name || name.length > 120) throw new InvalidSchedule("Project and tag names must have 1–120 characters");
        if (type === "#") {
          if (project !== null) throw new InvalidSchedule("Use one #project per task");
          project = name;
        } else if (!tags.some((tag) => tag.toLowerCase() === name.toLowerCase())) tags.push(name);
      }, true);
  }
  consume(/(^|\s)(?:p([1-4])|!([1-4])|(!{1,3}))(?=\s|$)/gi, "priority", (pVal, bangNum, bangs) => {
    if (taggedPriority) throw new InvalidSchedule("Use one priority per task");
    taggedPriority = true;
    priority = bangs
      ? (bangs.length === 3 ? 1 : bangs.length === 2 ? 2 : 3)
      : (Number(pVal ?? bangNum) as Priority);
  }, true);

  let rule: string | null = null;
  let recurrenceMode: RecurrenceMode = "schedule";
  let days: Weekday[] = [];
  const calendar: { monthDay?: number | "last" } = {};
  function setRecurrence(frequency: Frequency, count: number, selected: Weekday[] = [], mode: RecurrenceMode = "schedule") {
    if (rule) throw new InvalidSchedule("Use one recurrence per task");
    if (count < 1 || count > 52) throw new InvalidSchedule("Recurrence interval must be 1–52");
    days = week.filter((day) => selected.includes(day));
    recurrenceMode = mode;
    rule = "FREQ=" + frequency + (count === 1 ? "" : ";INTERVAL=" + count)
      + (days.length ? ";BYDAY=" + days.join(",") : "")
      + (calendar.monthDay === "last" ? ";BYMONTHDAY=-1" : "");
  }
  function setMonthly(count: number, day: string | undefined, last: string | undefined, mode: RecurrenceMode = "schedule") {
    if (day !== undefined) {
      const number = Number(day);
      if (number < 1 || number > 31) throw new InvalidSchedule("Use a valid day of the month");
      calendar.monthDay = number;
    } else if (last) calendar.monthDay = "last";
    setRecurrence("MONTHLY", count, [], mode);
  }
  const koDays = (list: string) => (list.match(new RegExp(koDay, "g")) ?? []).map(weekday);
  const koComp = "(?:(완료\\s*후)\\s*)?";
  const enComp = "every(!)?";
  const compMode = (prefix?: string, bang?: string): RecurrenceMode => (prefix || bang ? "completion" : "schedule");

  consume(new RegExp(left + koComp + "(?:매달|매월)\\s*(?:(\\d{1,2})\\s*일(?!간)|(말일?|마지막\\s*날))(?:에|까지)?(!)?" + koRight, "gu"),
    "recurrence", (comp, day, last, bang) => setMonthly(1, day, last, compMode(comp, bang)));
  consume(new RegExp(left + "(?:monthly|" + enComp + "\\s+(?:(\\d+)\\s+)?months?)\\s+on\\s+(?:the\\s+)?"
    + "(?:(\\d{1,2})(?:st|nd|rd|th)?|(last\\s+day))" + right, "giu"),
    "recurrence", (bang, count, day, last) => setMonthly(Number(count ?? 1), day, last, compMode(undefined, bang)));
  consume(new RegExp(left + enComp + "\\s+(weekday|weekend)s?" + right, "giu"), "recurrence",
    (bang, kind) => setRecurrence("WEEKLY", 1, kind!.toLowerCase() === "weekday" ? workdays : weekend, compMode(undefined, bang)));
  consume(new RegExp(left + enComp + "\\s+other\\s+(day|week|month|year)" + right, "giu"), "recurrence",
    (bang, unit) => setRecurrence(frequencies[unit!.toLowerCase()[0]], 2, [], compMode(undefined, bang)));
  consume(new RegExp(left + enComp + "\\s+(" + enList + ")" + right, "giu"), "recurrence",
    (bang, list) => setRecurrence("WEEKLY", 1, (list!.match(new RegExp(enDay, "gi")) ?? []).map(weekday), compMode(undefined, bang)));
  consume(new RegExp(left + koComp + "(?:매주\\s*(평일|주말)(?:\\s*마다|에)?|(평일|주말)\\s*마다)(!)?" + koRight, "gu"), "recurrence",
    (comp, weekly, each, bang) => setRecurrence("WEEKLY", 1, (weekly ?? each) === "평일" ? workdays : weekend, compMode(comp, bang)));
  consume(new RegExp(left + koComp + "격주(?:\\s*(" + koList + "))?(?:\\s*마다|에)?(!)?" + koRight, "gu"), "recurrence",
    (comp, list, bang) => setRecurrence("WEEKLY", 2, list ? koDays(list) : [], compMode(comp, bang)));
  consume(new RegExp(left + koComp + "매주\\s*(" + koList + ")(?:\\s*마다|에)?(!)?" + koRight, "gu"), "recurrence",
    (comp, list, bang) => setRecurrence("WEEKLY", 1, koDays(list!), compMode(comp, bang)));
  consume(new RegExp(left + koComp + "(" + koEveryDayList + ")\\s*마다(!)?" + koRight, "gu"), "recurrence",
    (comp, list, bang) => setRecurrence("WEEKLY", 1, koDays(list!), compMode(comp, bang)));
  consume(new RegExp(left + koComp + "(\\d{1,2})\\s*(일|주|개월|달|년)\\s*마다(!)?" + koRight, "gu"), "recurrence",
    (comp, count, unit, bang) => setRecurrence(frequencies[unit![0]], Number(count), [], compMode(comp, bang)));
  consume(new RegExp(left + koComp + "(일|주|달|월|년|해)\\s*마다(!)?" + koRight, "gu"), "recurrence",
    (comp, unit, bang) => setRecurrence(frequencies[unit!], 1, [], compMode(comp, bang)));
  consume(new RegExp(left + enComp + "\\s+(?:(\\d+)\\s+)?(days?|weeks?|months?|years?)" + right + "|"
      + left + "(daily|weekly|monthly|yearly|annually)(!)?" + right, "giu"), "recurrence",
    (bang, count, unit, shorthand, shortBang) =>
      setRecurrence(shorthand?.toLowerCase() === "annually" ? "YEARLY" : frequencies[(unit ?? shorthand)!.toLowerCase()[0]],
        Number(count ?? 1), [], compMode(undefined, bang ?? shortBang)));
  consume(new RegExp(left + koComp + "(매일|매주|매달|매월|매년|매해)(!)?" + koRight, "gu"), "recurrence",
    (comp, word, bang) => setRecurrence(frequencies[word![1]], 1, [], compMode(comp, bang)));

  let durationMinutes: number | null = null;
  function setDuration(hours: number, mins: number) {
    if (durationMinutes !== null) throw new InvalidSchedule("Use one duration per task");
    const total = hours * 60 + mins;
    if (total < 1 || total > 1440) throw new InvalidSchedule("Duration must be 1–1440 minutes");
    durationMinutes = total;
  }
  consume(new RegExp(left + "(?:(\\d{1,2})\\s*시간\\s*(?:(\\d{1,2})\\s*분|(반))?|(\\d{1,4})\\s*분)\\s*(?:동안|간)" + koRight, "gu"),
    "duration", (h, hm, half, m) => setDuration(Number(h ?? 0), half ? 30 : Number(hm ?? m ?? 0)));
  consume(new RegExp(left + "for\\s+(?:(\\d{1,2})\\s*(?:hours?|hrs?|h)(?:\\s*(\\d{1,2})\\s*(?:minutes?|mins?|m))?|(\\d{1,4})\\s*(?:minutes?|mins?|m))" + right, "giu"),
    "duration", (h, hm, m) => setDuration(Number(h ?? 0), Number(hm ?? m ?? 0)));

  let explicitDate: Temporal.PlainDate | undefined;
  function setDate(date: Temporal.PlainDate) {
    if (explicitDate) throw new InvalidSchedule("Use one due date per task");
    explicitDate = date;
  }
  const baseMonday = today.subtract({ days: today.dayOfWeek - 1 });
  consume(new RegExp(left + "(?:다음\\s*주말(?:에|까지)?" + koRight + "|next\\s+weekend" + right + ")", "giu"), "date",
    () => setDate(baseMonday.add({ days: 12 })));
  consume(new RegExp(left + "(?:(?:이번\\s*)?주말(?:에|까지)?" + koRight + "|this\\s+weekend" + right + ")", "giu"), "date",
    () => {
      // Upcoming Saturday of the current week, or today if already Saturday/Sunday.
      const daysToSat = today.dayOfWeek <= 6 ? 6 - today.dayOfWeek : 0;
      setDate(today.add({ days: daysToSat }));
    });
  consume(new RegExp(left + "(?:이번\\s*달\\s*말일?|월말)(?:에|까지)?" + koRight + "|"
    + left + "end\\s+of\\s+(?:this\\s+)?month" + right, "giu"), "date",
    () => setDate(today.with({ day: today.daysInMonth })));
  consume(new RegExp(left + "(?:다음\\s*주\\s*(" + koDay + ")(?:에|까지)?" + koRight
    + "|next\\s+week\\s+(" + enDay + ")" + right + "|next\\s+(" + enDay + ")" + right + ")", "giu"), "date",
    (kr, enWeek, en) => setDate(baseMonday.add({ days: 7 + week.indexOf(weekday(kr ?? enWeek ?? en!)) })));
  consume(new RegExp(left + "(?:다음\\s*주(?:에|까지)?" + koRight + "|next\\s+week" + right + ")", "giu"), "date",
    () => setDate(baseMonday.add({ days: 7 })));
  consume(new RegExp(left + "(?:이번\\s*주\\s*(" + koDay + ")(?:에|까지)?" + koRight
    + "|this\\s+(?:week\\s+)?(" + enDay + ")" + right + ")", "giu"), "date",
    (kr, en) => setDate(baseMonday.add({ days: week.indexOf(weekday(kr ?? en!)) })));
  let bareWeekday = false;
  consume(new RegExp(left + "([월화수목금토일]요일)(?:에|까지)?" + koRight, "gu"), "date",
    (kr) => {
      const targetDow = week.indexOf(weekday(kr!)) + 1;
      const delta = (targetDow - today.dayOfWeek + 7) % 7;
      setDate(today.add({ days: delta }));
      bareWeekday = true;
    });
  consume(new RegExp(left + "(오늘|내일|모레|글피)(?:까지)?" + koRight + "|"
    + left + "(day\\s+after\\s+tomorrow|tomorrow|today)" + right, "giu"), "date",
    (kr, en) => {
      const word = (kr ?? en ?? "").toLowerCase();
      const offset = word === "오늘" || word === "today" ? 0
        : word === "내일" || word === "tomorrow" ? 1
          : word === "글피" ? 3 : 2;
      setDate(today.add({ days: offset }));
    });
  consume(new RegExp(left + "(\\d{1,3})\\s*(일|주|개월|달)\\s*(?:후|뒤)(?:에|까지)?" + koRight + "|"
    + left + "in\\s+(\\d{1,3})\\s+(days?|weeks?|months?)" + right, "giu"), "date",
    (krCount, krUnit, enCount, enUnit) => {
      const count = Number(krCount ?? enCount);
      if (krUnit === "개월" || krUnit === "달" || enUnit?.toLowerCase().startsWith("m")) {
        setDate(today.add({ months: count }));
      } else {
        setDate(today.add(krUnit === "주" || enUnit?.toLowerCase().startsWith("w") ? { weeks: count } : { days: count }));
      }
    });
  consume(new RegExp(left + "(\\d{1,2})\\s*월\\s*(\\d{1,2})\\s*일(?!간)(?:에|까지)?" + koRight, "gu"), "date",
    (month, day) => {
      // A month and day without a year means the next time that date comes around.
      const valid = Temporal.PlainDate.from({ year: 2000, month: Number(month), day: Number(day) }, { overflow: "reject" });
      for (let year = today.year; ; year++) {
        const date = valid.with({ year });
        if (date.day === valid.day && Temporal.PlainDate.compare(date, today) >= 0) {
          setDate(date);
          break;
        }
      }
    });
  consume(new RegExp(left + "(\\d{4})([-./])(\\d{1,2})\\2(\\d{1,2})(?![-./]\\d)(?:(?:에|까지)" + koRight + "|" + right + ")", "gu"), "date",
    (y, _sep, m, d) => setDate(Temporal.PlainDate.from({ year: Number(y), month: Number(m), day: Number(d) }, { overflow: "reject" })));

  // `open` marks an hour written without 오전/오후 or am/pm; it is stored as the morning reading until
  // the rest of the entry is known. `midnight` marks 자정/midnight, which ends a named date.
  const clock: { time?: Temporal.PlainTime; nextDay?: boolean; smallHours?: boolean; open?: boolean; midnight?: boolean } = {};
  /** The end of a time range ("2시~3시"), turned into a duration once the start is settled. */
  let rangeEnd: { minutes: number; open: boolean } | undefined;
  function setRelativeTime(hours: number, minutes: number) {
    if (clock.time) throw new InvalidSchedule("Use one due time per task");
    if (hours === 0 && minutes === 0) throw new InvalidSchedule("Use a positive time offset");
    if (hours > 48 || minutes > 1440) throw new InvalidSchedule("Time offset is too large");
    const target = localNow.add({ hours, minutes });
    setDate(target.toPlainDate());
    clock.time = target.toPlainTime().with({ second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
  }
  consume(new RegExp(left + "(?:(\\d{1,2})\\s*시간\\s*(?:(\\d{1,2})\\s*분\\s*)?|(\\d{1,3})\\s*분\\s*)(?:후|뒤)(?:에|까지)?" + koRight, "gu"),
    "time", (h, hm, m) => setRelativeTime(Number(h ?? 0), Number(hm ?? m ?? 0)));
  consume(new RegExp(left + "in\\s+(?:(\\d{1,2})\\s*(?:hours?|hrs?|h)(?:\\s+(\\d{1,2})\\s*(?:minutes?|mins?|m))?|(\\d{1,3})\\s*(?:minutes?|mins?))" + right, "giu"),
    "time", (h, hm, m) => setRelativeTime(Number(h ?? 0), Number(hm ?? m ?? 0)));
  function readClock(hourValue: string, minuteValue: string | undefined, period?: string) {
    let hour = Number(hourValue);
    let open = false, nextDay = false, smallHours = false;
    // "07:30" and "19시" are already 24-hour times; "7시" and "7:30" could be either half of the day.
    if (!period && hour >= 1 && hour <= 12 && !hourValue.startsWith("0")) {
      open = true;
      hour %= 12;
    }
    if (period) {
      if (hour < 1 || hour > 12) throw new InvalidSchedule("Use 1–12 with AM/PM or 오전/오후");
      const word = period.toLowerCase();
      if (["am", "오전", "아침", "새벽"].includes(word)) hour %= 12;
      else if (["pm", "오후", "저녁"].includes(word)) hour = hour % 12 + 12;
      else if (word === "낮") hour = hour >= 11 ? hour : hour + 12;
      else {
        // 밤 6시–11시 is the evening, 밤 12시 is the midnight that ends the day, 밤 1시–5시 is after midnight.
        nextDay = hour === 12;
        smallHours = hour < 6;
        hour = hour === 12 ? 0 : hour >= 6 ? hour + 12 : hour;
      }
    }
    const time = Temporal.PlainTime.from({ hour, minute: Number(minuteValue ?? 0) }, { overflow: "reject" });
    return { time, open, nextDay, smallHours };
  }
  function setTime(hourValue: string, minuteValue: string | undefined, period?: string) {
    if (clock.time) throw new InvalidSchedule("Use one due time per task");
    const read = readClock(hourValue, minuteValue, period);
    clock.time = read.time;
    if (read.open) clock.open = true;
    if (read.nextDay) clock.nextDay = true;
    if (read.smallHours) clock.smallHours = true;
  }
  const minutesOf = (time: Temporal.PlainTime) => time.hour * 60 + time.minute;
  /** A range "start~end": the start is the due time, the end becomes the duration. */
  function setRange(start: [string, string | undefined, string | undefined], end: [string, string | undefined, string | undefined]) {
    setTime(...start);
    const last = readClock(...end);
    if (clock.open && !last.open) {
      // "2시~오후 3시": the open start takes the half of the day that comes before the end.
      const later = clock.time!.add({ hours: 12 });
      if (Temporal.PlainTime.compare(later, last.time) <= 0 || Temporal.PlainTime.compare(clock.time!, last.time) > 0) {
        clock.time = later;
      }
      clock.open = false;
    }
    rangeEnd = { minutes: minutesOf(last.time), open: last.open };
  }
  const koHalf = "\\s*(반)(?=(?:쯤|경)?(?:에|까지|부터)?(?:$|[^가-힣]))";
  const koParticleAhead = "(?:(?:쯤|경)?(?:에|까지|부터)|쯤|경)(?=$|[^가-힣])";
  const koBareHour = "\\s*시(?=$|[^가-힣]|반(?=(?:쯤|경)?(?:에|까지|부터)?(?:$|[^가-힣]))|" + koParticleAhead + ")";
  const koPeriodHour = "\\s*시(?!간|리즈|즌)";
  const koClock = (hour: string) =>
    "(?:(" + koPeriod + ")\\s*)?(\\d{1,2})" + hour + "(?:\\s*(\\d{1,2})\\s*분|" + koHalf + ")?";
  consume(new RegExp(left + koClock("(?:" + koBareHour + ")?") + "\\s*(?:~|-|–|부터)\\s*" + koClock(koBareHour)
    + "(?:쯤|경)?(?:에|까지)?(?=$|\\s|[,.!?]|[가-힣])", "gu"), "time",
    (p1, h1, m1, half1, p2, h2, m2, half2) =>
      setRange([h1!, half1 ? "30" : m1, p1], [h2!, half2 ? "30" : m2, p2]));
  consume(new RegExp(left + "(?:at\\s+|from\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\s*(?:-|–|~|to)\\s*(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)"
    + right, "giu"), "time", (h1, m1, p1, h2, m2, p2) => setRange([h1!, m1, p1], [h2!, m2, p2]));
  consume(new RegExp(left + "(?:at\\s+|from\\s+)?(\\d{1,2}):(\\d{2})\\s*(?:-|–|~|to)\\s*(\\d{1,2}):(\\d{2})" + right, "giu"), "time",
    (h1, m1, h2, m2) => setRange([h1!, m1, undefined], [h2!, m2, undefined]));
  consume(new RegExp(left + "(?:(" + koPeriod + ")\\s*(\\d{1,2})" + koPeriodHour + "|(\\d{1,2})" + koBareHour + ")"
    + "(?:\\s*(\\d{1,2})\\s*분|" + koHalf + ")?(?:쯤|경)?(?:에|까지|부터)?(?=$|\\s|[,.!?]|[가-힣])", "gu"), "time",
    (period, periodHour, bareHour, minute, half) => setTime((periodHour ?? bareHour)!, half ? "30" : minute, period));
  consume(new RegExp(left + "(?:at\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)" + right, "giu"), "time",
    (hour, minute, period) => setTime(hour!, minute, period));
  consume(new RegExp(left + "(?:(" + koPeriod + ")\\s*|at\\s+)?(\\d{1,2}):(\\d{2})(?:(?:에|까지)" + koRight + "|" + right + ")", "giu"), "time",
    (period, hour, minute) => setTime(hour!, minute, period));
  consume(new RegExp(left + "(정오|자정)(?:까지)?" + koRight + "|" + left + "(?:at\\s+)?(noon|midnight)" + right, "giu"), "time",
    (kr, en) => {
      const noon = kr === "정오" || en?.toLowerCase() === "noon";
      setTime("12", undefined, noon ? "pm" : "am");
      clock.midnight = !noon;
    });

  // Date-paired Korean time-of-day keywords ("오늘 아침 조깅", "내일 저녁 운동", "오늘 밤 산책") when no explicit clock
  // was given, without stealing standalone titles ("아침 운동", "점심 약속") or meal phrases ("오늘 저녁 먹기").
  const koTimeOfDay: Record<string, [string, string]> = {
    아침: ["9", "am"], 오전: ["9", "am"], 점심: ["12", "pm"], 오후: ["2", "pm"], 저녁: ["7", "pm"], 밤: ["9", "pm"],
  };
  const mealContinuations = /^(?:식사|먹|메뉴|밥|요리|준비|장보기|약속)/u;
  if (!clock.time && explicitDate) {
    const dateToken = tokens.find((token) => token.kind === "date");
    if (dateToken && !/(?:에|까지)$/.test(dateToken.text)) {
      const afterDate = remaining.slice(dateToken.end);
      const todMatch = /^(\s+)(아침|오전|점심|오후|저녁|밤)(에|까지)?(?=$|\s|[,.!?])/u.exec(afterDate);
      if (todMatch) {
        const [full, lead, word, particle] = todMatch;
        const tokenStart = dateToken.end + lead.length;
        const tokenEnd = dateToken.end + full.length;
        const restAfter = remaining.slice(tokenEnd).trimStart();
        const candidateRemaining = remaining.slice(0, tokenStart) + " ".repeat(tokenEnd - tokenStart) + remaining.slice(tokenEnd);
        const hasTitleLeft = candidateRemaining.replace(/\s+/g, " ").trim().length > 0;
        const isMealNoun = !particle && (word === "아침" || word === "점심" || word === "저녁") && mealContinuations.test(restAfter);
        if (!isMealNoun && (hasTitleLeft || options.draft || Boolean(particle))) {
          const [hour, period] = koTimeOfDay[word];
          setTime(hour, "00", period);
          tokens.push({ kind: "time", start: tokenStart, end: tokenEnd, text: remaining.slice(tokenStart, tokenEnd) });
          remaining = candidateRemaining;
        }
      }
    }
  }

  for (const { start, end, text: word } of literals ?? []) {
    remaining = remaining.slice(0, start) + word + remaining.slice(end);
  }
  // Apply the calendar anchor BEFORE resolving weekdays/month ends, never by moving a resolved instant.
  if (options.shownDate && !explicitDate && (clock.time || rule)) {
    explicitDate = Temporal.PlainDate.from(options.shownDate);
  }
  const title = remaining.replace(/\s+/g, " ").trim();
  if ((!title && !options.draft) || title.length > 500) throw new InvalidSchedule("Task title must have 1–500 characters");
  const settle = () => clock.time && clock.open && isAfternoon(clock.time) ? clock.time.add({ hours: 12 }) : clock.time;
  let time = settle();
  /** Picks the half of the day a person most likely means by an hour written without 오전/오후. */
  function isAfternoon(morning: Temporal.PlainTime): boolean {
    if (morningWords.test(title)) return false;
    if (eveningWords.test(title)) return true;
    // 1시–5시 and 12시 are almost never the small hours.
    if (morning.hour < 6) return true;
    // A repeating task or another day has no "now" to be near, so 6시–11시 reads as the morning.
    if (rule || (explicitDate && !explicitDate.equals(today))) return false;
    const current = localNow.toPlainTime();
    if (Temporal.PlainTime.compare(morning, current) > 0) return false;
    if (Temporal.PlainTime.compare(morning.add({ hours: 12 }), current) > 0) return true;
    // Both have passed: "오늘 9시" stays today, a bare "9시" moves to tomorrow morning.
    return explicitDate !== undefined;
  }
  let due_at: string | null = null;
  const monthDay = calendar.monthDay;
  if (monthDay !== undefined) {
    if (clock.nextDay) throw new InvalidSchedule("Use 자정 or 00:00 for the start of a repeating day of the month");
    const start = explicitDate ?? today;
    const month = start.with({ day: 1 });
    for (let offset = 0; offset <= 2; offset++) {
      const first = month.add({ months: offset });
      const day = monthDay === "last" ? first.daysInMonth : monthDay;
      if (day > first.daysInMonth) continue;
      const date = first.with({ day });
      if (Temporal.PlainDate.compare(date, start) < 0) continue;
      const candidate = instantOn(date, time ?? null, input.timezone).toInstant();
      if (time && !explicitDate && Temporal.Instant.compare(candidate, now) <= 0) continue;
      due_at = candidate.toString();
      break;
    }
  } else if (explicitDate || time || rule) {
    // 밤 12시 ends the given date and 밤 1시–5시 falls after its midnight, so both land on the next calendar day.
    // 자정 on a named date is the same midnight, so "오늘 자정 마감" is tonight rather than this morning.
    const afterMidnight = clock.nextDay || clock.smallHours;
    const shift = afterMidnight || (clock.midnight && !rule) ? 1 : 0;
    // Set inside consume() callbacks, which the compiler does not follow.
    const series = rule as string | null;
    if (series && afterMidnight && days.length) {
      // "매주 금요일 밤 12시" is the midnight after each Friday, so the repeat moves to Saturday.
      days = week.filter((day) => days.includes(week[(week.indexOf(day) + 6) % 7]));
      rule = series.replace(/BYDAY=[A-Z,]+/, "BYDAY=" + days.join(","));
    }
    if (bareWeekday && !rule && time && explicitDate?.equals(today)
      && Temporal.Instant.compare(instantOn(today.add({ days: shift }), time, input.timezone).toInstant(), now) <= 0) {
      // A weekday named on that day, at a time already past, means next week's.
      explicitDate = today.add({ weeks: 1 });
      time = settle();
    }
    let date = explicitDate ? explicitDate.add({ days: shift }) : today;
    for (let offset = 0; offset <= 7; offset++, date = date.add({ days: 1 })) {
      if (days.length && !days.includes(week[date.dayOfWeek - 1])) continue;
      const candidate = instantOn(date, time ?? null, input.timezone).toInstant();
      if (time && !explicitDate && Temporal.Instant.compare(candidate, now) <= 0) continue;
      due_at = candidate.toString();
      break;
    }
  }
  /** Minutes from the settled start to the first matching end after it. */
  function rangeDuration(): number | null {
    if (!rangeEnd || !time) return null;
    const start = minutesOf(time);
    let end = rangeEnd.minutes;
    while (end <= start) end += rangeEnd.open ? 720 : 1440;
    return end - start;
  }
  tokens.sort((a, b) => a.start - b.start);
  return {
    task: { title, due_at, all_day: due_at !== null && time === undefined, timezone: input.timezone,
      recurrence_rule: rule, recurrence_mode: rule ? recurrenceMode : "schedule",
      recurrence_local_time: rule && time ? time.toString() : null,
      duration_minutes: durationMinutes ?? rangeDuration(),
      project, tags, priority },
    text, tokens,
  };
}

export function parseTask(input: ParseTaskInput): ParsedTask {
  return analyzeTask(input).task;
}
