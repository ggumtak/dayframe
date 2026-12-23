import { appName, type LinkedApp, linkOf } from "../../../packages/shared/appLinks.ts";
import { MAX_BREAK_IDEA_CHARS, parseBreakIdeas, sameIdea } from "../../../packages/shared/breakIdeas.ts";
import { allDayKinds, type HabitDays, habitDaysList, normalizeHabitDays, normalizeWeekdays, parseDayTypeState } from "../../../packages/shared/dayTypes.ts";
import { BUILT_IN_MINUTES, MAX_MINUTES, MAX_POMODORO_SUBJECTS, normalizeDurations, normalizePomodoro } from "../../../packages/shared/durations.ts";
import { canFollow, descendantIds, type HabitPlacementInfo, habitTimeGroup, type HabitTimeOfDay, TIME_GROUP_ORDER, WAKE } from "../../../packages/shared/habitLinks.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { patchHabitMeta } from "../../../packages/shared/recordCleanup.ts";
import { isReminderTime } from "../../../packages/shared/reminderPrefs.ts";
import { normalizeRotationGroup, normalizeRotationGroups, type PomodoroRotationGroup } from "../../../packages/shared/rotations.ts";
import { repositionInTodayOrder } from "../../../packages/shared/taskLinks.ts";
import type { Habit } from "../../../packages/shared/types.ts";
import { appProperty, chooseApp, linkedApps, metaKey, requireApps, rotationsKey, showApps } from "./appLinks.ts";
import { ApiProblem, type Supabase } from "./http.ts";
import { asMap, editRecord, isObject, type Read } from "./records.ts";
import { reference, type TaskAccess } from "./taskDetails.ts";

// What a habit has besides its name and goal, and what 루틴 실행 and breaks use: 교차 뽀모도로 rotations, break ideas and
// own run lengths. All of it is account records, as on the phone. Entries and fields this server does not know stay in them.
type Args = Record<string, unknown>;

const remindersKey = "dayframe-reminder-overrides", orderKey = "dayframe-today-order-v1", dayTypesKey = "dayframe-day-type-v1";
const ideasKey = "dayframe-break-ideas-v1", lengthsKey = "dayframe-routine-durations-v1";
const MAX_REST = 120, MAX_ROUNDS = 12, MAX_NAME = 60, MAX_QUOTE = 40;

const between = (minimum: number, maximum: number, description?: string) => ({ type: "integer", minimum, maximum, ...(description ? { description } : {}) });
const pomodoroProperties = {
  focus_minutes: between(1, MAX_MINUTES), rest_minutes: between(0, MAX_REST), rounds: between(0, MAX_ROUNDS, "0 repeats until the owner stops"),
  subjects: { type: "array", maxItems: MAX_POMODORO_SUBJECTS,
    description: "The whole list in turn order, 2–12. One that was there keeps its habit, app and minutes unless given. On a habit [] ends the turns",
    items: { type: "object", required: ["name"], additionalProperties: false, properties: {
      name: { type: "string", maxLength: MAX_NAME }, minutes: between(0, MAX_MINUTES, "Own focus length, 0 for the common one"),
      habit_id: { type: "string", description: "Habit it counts for, or none. A name equal to a habit's links by itself" }, app: appProperty,
    } } },
} as const;

/** What add_habit and edit_item habits take. */
export const habitProperties = {
  emoji: { type: "string", description: "One emoji, or none" },
  quote: { type: "string", maxLength: MAX_QUOTE, description: "응원 문구. Empty string clears it" },
  priority: between(1, 4), time_of_day: { type: "string", enum: [...TIME_GROUP_ORDER] },
  start_after: { description: "Comes after this active habit, after waking up (wake), or none",
    oneOf: [{ type: "string", enum: [WAKE, "none"] }, { type: "object", properties: { habit_id: { type: "string" } }, required: ["habit_id"], additionalProperties: false }] },
  day_kinds: { type: "array", items: { type: "string" }, description: "Active IDs from get_day_types it belongs to. [] is every day" },
  weekdays: { type: "array", items: between(1, 7), description: "1 Monday to 7 Sunday. [] is every weekday" },
  reminder: { type: "string", description: "HH:MM in the habit's time zone, or off" },
  run_minutes: between(0, MAX_MINUTES, "Length in 루틴 실행, instead of a Pomodoro. 0: until marked done"),
  ...pomodoroProperties, app: appProperty,
} as const;
const habitFields = Object.keys(habitProperties);
export const hasHabitDetails = (args: Args) => habitFields.some(field => field in args);

export const runAreas = ["rotations", "break_ideas", "run_lengths"] as const;
export const isRunArea = (area: unknown): area is typeof runAreas[number] => runAreas.some(name => name === area);
export const runProperties = {
  ideas: { type: "array", items: { type: "string", maxLength: MAX_BREAK_IDEA_CHARS }, minItems: 1, maxItems: 20 },
  add_minutes: { type: "array", items: between(1, MAX_MINUTES), maxItems: 20 },
  remove_minutes: { type: "array", items: between(1, MAX_MINUTES), maxItems: 20 },
} as const;
export const habitHelp = "habits also take id with any of emoji, quote, priority, time_of_day, start_after, day_kinds, weekdays, reminder, run_minutes, app, or a Pomodoro (focus_minutes, rest_minutes, rounds, subjects), without name or expected. The goal changes only in the app. "
  + "rotations (교차 뽀모도로): a new one takes name and subjects, optional focus_minutes (25), rest_minutes (5), rounds (0); to change one supply id, expected (current name) and only what changes. "
  + "break_ideas (쉬는 시간에 할 것): ideas adds them. run_lengths (루틴 실행 lengths): add_minutes and/or remove_minutes. Read these three with list_habits view run_setup. ";

function only(args: Args, allowed: readonly string[], message = "") {
  const extra = Object.keys(args).find(key => !allowed.includes(key));
  if (extra) throw new RecordError(extra + " does not belong to this edit." + message);
}
function line(value: unknown, field: string, max: number) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!text || text.length > max) throw new RecordError(field + " needs 1–" + max + " characters.");
  return text;
}
function whole(value: unknown, field: string, min: number, max: number) {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new RecordError(field + " must be a whole number from " + min + " to " + max + ".");
  return value as number;
}
const plain = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();
const without = (entry: Args) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined));
function rows(payload: unknown): readonly unknown[] {
  if (payload === null) return [];
  if (!Array.isArray(payload)) throw new RecordError("Unreadable record. Do not overwrite.");
  return payload;
}

/** One edit, run once more when its reply was lost: each change here finds nothing left to do if the first one arrived. */
async function save(db: Supabase, read: Read, key: string, change: (payload: unknown) => unknown) {
  try {
    await editRecord(db, read, key, change);
  } catch (error) {
    if (error instanceof RecordError || (error instanceof ApiProblem && error.status === 401)) throw error;
    await editRecord(db, read, key, change);
  }
}

type Live = ReadonlyMap<string, string>;
const liveHabits = async (api: TaskAccess): Promise<Live> =>
  new Map((await api.all<Habit>("habits", Infinity)).filter(habit => !habit.archived_at).map(habit => [habit.id, habit.name]));
async function appsFor(api: TaskAccess, read: Read, args: Args): Promise<LinkedApp[]> {
  if (!("app" in args) && !(Array.isArray(args.subjects) && args.subjects.some(item => isObject(item) && "app" in item))) return [];
  requireApps(api.personal);
  return api.records(db => linkedApps(db, read));
}

/** The new list of subjects. One with a name that was there starts from its stored entry, so nothing it had is lost. */
function planSubjects(given: unknown, live: Live, apps: readonly LinkedApp[], self?: string): (stored: unknown) => Args[] {
  if (!Array.isArray(given) || given.length < 2 || given.length > MAX_POMODORO_SUBJECTS) throw new RecordError("subjects takes 2–" + MAX_POMODORO_SUBJECTS + " subjects.");
  const plans = given.map(item => {
    if (!isObject(item)) throw new RecordError("Each subject is an object with a name.");
    only(item, ["name", "minutes", "habit_id", "app"]);
    const name = line(item.name, "A subject's name", MAX_NAME), patch: Args = {};
    if ("minutes" in item) patch.minutes = whole(item.minutes, "A subject's minutes", 0, MAX_MINUTES) || undefined;
    if ("habit_id" in item) {
      const id = typeof item.habit_id === "string" ? item.habit_id.trim().toLowerCase() : "";
      if (id !== "none" && (!live.has(id) || id === self)) throw new RecordError("A subject's habit_id must be another active habit from list_habits, or none.");
      patch.habitId = id === "none" ? undefined : id;
    }
    if ("app" in item) {
      const link = chooseApp(apps, item.app);
      Object.assign(patch, { app: link?.app, appLabel: link?.appLabel });
    }
    return { name, patch };
  });
  return stored => {
    const left = (Array.isArray(stored) ? stored : []).filter((row): row is Args & { name: string } => isObject(row) && typeof row.name === "string");
    return plans.map(({ name, patch }) => {
      const at = left.findIndex(row => plain(row.name) === plain(name));
      const old: Args = at < 0 ? {} : left.splice(at, 1)[0];
      // A link to a habit that is gone gives way to the active habit of that name.
      const named = at >= 0 && (!old.habitId || live.has(old.habitId as string)) ? undefined
        : [...live].find(([id, habit]) => id !== self && plain(habit) === plain(name))?.[0];
      return without({ ...old, name, ...(named ? { habitId: named } : {}), ...patch });
    });
  };
}

const timing = (args: Args) => ({
  focus: "focus_minutes" in args ? whole(args.focus_minutes, "focus_minutes", 1, MAX_MINUTES) : undefined,
  rest: "rest_minutes" in args ? whole(args.rest_minutes, "rest_minutes", 0, MAX_REST) : undefined,
  rounds: "rounds" in args ? whole(args.rounds, "rounds", 0, MAX_ROUNDS) : undefined,
});
const hasPomodoro = (args: Args) => Object.keys(pomodoroProperties).some(field => field in args);

const showSubjects = (subjects: PomodoroRotationGroup["items"], personal: boolean) => subjects.map(subject => {
  const link = personal ? linkOf(subject) : undefined;
  return { name: subject.name, ...(subject.minutes ? { minutes: subject.minutes } : {}), ...(subject.habitId ? { habit_id: subject.habitId } : {}),
    ...(link ? { app: appName(link) } : {}) };
});
const showRotation = ({ id, name, items, focus, rest, cycles }: PomodoroRotationGroup, personal: boolean) =>
  ({ id, name, focus_minutes: focus, rest_minutes: rest, rounds: cycles ?? 0, subjects: showSubjects(items, personal) });

/** One habit's details under the names habits takes. Anything unreadable is left out. */
function showDetails(meta: unknown, reminder: unknown, personal: boolean) {
  const own = isObject(meta) ? meta : {};
  const text = (key: string) => typeof own[key] === "string" && own[key] ? own[key] as string : undefined;
  const pomodoro = normalizePomodoro(own.pomodoro), after = text("after"), link = personal ? linkOf(own) : undefined;
  const days = typeof own.days === "string" || Array.isArray(own.days) ? habitDaysList(own.days as HabitDays) : [];
  return without({
    emoji: text("emoji"), quote: text("quote"), priority: [1, 2, 3, 4].includes(own.priority as number) ? own.priority : undefined,
    time_of_day: (TIME_GROUP_ORDER as readonly unknown[]).includes(own.timeOfDay) ? own.timeOfDay : undefined,
    start_after: after && (after === WAKE ? WAKE : { habit_id: after }), day_kinds: days.length ? days : undefined, weekdays: normalizeWeekdays(own.weekdays),
    reminder: isReminderTime(reminder) ? reminder : undefined, app: link && appName(link),
    ...(pomodoro ? { pomodoro: { focus_minutes: pomodoro.focus, rest_minutes: pomodoro.rest, rounds: pomodoro.rounds ?? 0,
      ...(pomodoro.subjects ? { subjects: showSubjects(pomodoro.subjects, personal) } : {}) } }
      : { run_minutes: Number.isInteger(own.minutes) && (own.minutes as number) > 0 ? own.minutes : undefined }),
  });
}

/** Details by habit. Habits are still listed when these cannot be read. */
export async function habitReader(api: TaskAccess, read: Read): Promise<(id: string) => Args> {
  const [meta, reminders] = (await api.records(db => Promise.all([read(db, metaKey), read(db, remindersKey)])).catch(() => [])).map(row => row?.payload);
  const own = isObject(meta) ? meta : {}, times = isObject(reminders) && isObject(reminders.habits) ? reminders.habits : {};
  return id => showDetails(own[id], times[id], api.personal);
}

export interface HabitPlan {
  /** Saves the details of this habit. Returns what could not be saved, and why when nothing was. */
  finish(id: string): Promise<{ failed: string[]; error?: unknown }>;
}
type Meta = Record<string, HabitPlacementInfo & { pomodoro?: unknown }>;

/** Checks every detail before anything is written, so a wrong ID or name never leaves a half-applied change. */
export async function planHabit(api: TaskAccess, read: Read, id: string | undefined, args: Args): Promise<HabitPlan> {
  const patch: Args = {};
  if ("emoji" in args) {
    const emoji = typeof args.emoji === "string" ? args.emoji.trim() : "";
    if (emoji !== "none" && (emoji.length > 8 || /[\s\p{L}]/u.test(emoji) || !/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji))) throw new RecordError("emoji must be one emoji, or none.");
    patch.emoji = emoji === "none" ? undefined : emoji;
  }
  if ("quote" in args) patch.quote = args.quote === "" ? undefined : line(args.quote, "quote", MAX_QUOTE);
  if ("priority" in args) patch.priority = whole(args.priority, "priority", 1, 4);
  if ("weekdays" in args) {
    if (!Array.isArray(args.weekdays)) throw new RecordError("weekdays is a list of 1 (Monday) to 7 (Sunday).");
    args.weekdays.forEach(day => whole(day, "A weekday", 1, 7));
    patch.weekdays = normalizeWeekdays(args.weekdays);
  }
  if ("day_kinds" in args) {
    const state = parseDayTypeState(JSON.stringify((await api.records(db => read(db, dayTypesKey)))?.payload ?? {}));
    const active = allDayKinds(state.custom, state.hiddenBuiltins).map(kind => kind.id as string), kinds = args.day_kinds;
    if (!Array.isArray(kinds) || !kinds.every(kind => active.includes(kind))) throw new RecordError("day_kinds takes active IDs from get_day_types: " + active.join(", ") + ".");
    patch.days = normalizeHabitDays(kinds, active);
  }

  const live: Live = "start_after" in args || "subjects" in args ? await liveHabits(api) : new Map();
  const time = args.time_of_day as HabitTimeOfDay | undefined;
  if ("time_of_day" in args && !TIME_GROUP_ORDER.some(group => group === time)) throw new RecordError("time_of_day must be " + TIME_GROUP_ORDER.join(", ") + ".");
  let parent: string | undefined;
  if ("start_after" in args && args.start_after !== "none") {
    if (time) throw new RecordError("A habit that starts after something is listed with it. Send start_after or time_of_day, not both.");
    parent = args.start_after === WAKE ? WAKE : reference(args.start_after, ["habit_id"], "start_after must be {habit_id}, wake or none.")[1];
    if (parent !== WAKE && (!live.has(parent) || parent === id)) throw new RecordError("start_after needs another active habit from list_habits.");
  }
  // Choosing a time of day takes a habit out of its chain, as in the app.
  const placing = "start_after" in args || "time_of_day" in args;

  const apps = await appsFor(api, read, args);
  if ("app" in args) {
    const link = chooseApp(apps, args.app);
    Object.assign(patch, { app: link?.app, appLabel: link?.appLabel });
  }

  const pomodoro = hasPomodoro(args), { focus, rest, rounds } = timing(args);
  if ("run_minutes" in args) {
    if (pomodoro) throw new RecordError("Send run_minutes or a Pomodoro, not both.");
    Object.assign(patch, { minutes: whole(args.run_minutes, "run_minutes", 0, MAX_MINUTES) || undefined, pomodoro: undefined });
  }
  const noTurns = Array.isArray(args.subjects) && !args.subjects.length;
  const subjects = "subjects" in args && !noTurns ? planSubjects(args.subjects, live, apps, id) : undefined;
  const pomodoroOf = (stored: unknown) => {
    const old = normalizePomodoro(stored), kept = isObject(stored) ? stored : {};
    return without({ ...kept, focus: focus ?? old?.focus ?? 25, rest: rest ?? old?.rest ?? 5, rounds: rounds === undefined ? kept.rounds : rounds || undefined,
      subjects: noTurns ? undefined : subjects ? subjects(kept.subjects) : kept.subjects });
  };

  let reminder: string | undefined;
  if ("reminder" in args && args.reminder !== "off") {
    if (!isReminderTime(args.reminder)) throw new RecordError("reminder must be HH:MM, or off.");
    reminder = args.reminder.padStart(5, "0");
  }

  const change = (map: Meta, habit: string) => {
    const own: unknown = map[habit] ?? {};
    if (!isObject(own)) throw new RecordError("Unreadable record. Do not overwrite.");
    if (parent && !canFollow(habit, parent, map)) throw new RecordError("That habit already comes after this one.");
    const group = parent === WAKE ? "morning" : parent ? habitTimeGroup(parent, key => map[key], new Set([...Object.keys(map), ...live.keys()])) : time;
    return patchHabitMeta<HabitPlacementInfo & Args>(map as Record<string, HabitPlacementInfo & Args>, habit, {
      ...patch, ...(pomodoro ? { pomodoro: pomodoroOf(own.pomodoro), minutes: undefined } : {}),
      ...(placing ? { after: parent, ...(group ? { timeOfDay: group } : {}) } : {}),
    });
  };
  const steps: { name: string; run(id: string): Promise<unknown> }[] = [];
  if (placing || pomodoro || Object.keys(patch).length) {
    if (id) change(asMap((await api.records(db => read(db, metaKey)))?.payload ?? null) as Meta, id);
    steps.push({ name: "its details", run: habit => api.records(async db => {
      let followers: string[] = [], moved = false;
      await save(db, read, metaKey, payload => {
        const map = asMap(payload) as Meta, before = map[habit]?.after, next = change(map, habit);
        followers = next.descendants;
        moved ||= before !== parent || next.prevGroup !== next.nextGroup;
        return next.map;
      });
      // As in the app: in a hand-sorted Today the habit, with everything that follows it, goes where it now belongs.
      const key = (of: string) => "habit:" + of, anchor = parent && parent !== WAKE ? key(parent) : null;
      if (placing && (moved || anchor)) await save(db, read, orderKey, payload => Array.isArray(payload) && payload.every(item => typeof item === "string")
        ? repositionInTodayOrder(payload, key(habit), anchor, followers.map(key)) : payload);
    }) });
  }
  if ("reminder" in args) steps.push({ name: "the reminder", run: habit => api.records(db => save(db, read, remindersKey, payload => {
    const all = asMap(payload), habits = asMap(all.habits ?? null);
    if (reminder ? habits[habit] === reminder : !(habit in habits)) return payload;
    return { ...all, tasks: all.tasks ?? {}, habits: without({ ...habits, [habit]: reminder }) };
  })) });
  return { async finish(habit) {
    const failed: string[] = [];
    let error: unknown;
    for (const { name, run } of steps) {
      try {
        await run(habit);
      } catch (reason) {
        failed.push(name);
        error ??= reason;
      }
    }
    return { failed, ...(failed.length === steps.length ? { error } : {}) };
  } };
}

export async function editHabit(api: TaskAccess, read: Read, id: string, args: Args) {
  only(args, ["area", "id", ...habitFields], " Rename, archive and position are edits of their own.");
  const habit = (await api.all<Habit>("habits", Infinity)).find(item => item.id === id);
  if (!habit || habit.archived_at) throw new RecordError("Use an active habit ID from list_habits. Restore an archived one first.");
  const { failed, error } = await (await planHabit(api, read, id, args)).finish(id);
  if (error) throw error;
  return { habit: { id, name: habit.name, ...(await habitReader(api, read))(id) },
    ...(failed.length ? { warning: "Saved, except " + failed.join(" and ") + ". Try that part again." } : {}) };
}

/** Rotations, break ideas, own run lengths and, with 개인 기록, the apps that can be linked. */
export function readRunSetup(api: TaskAccess, read: Read) {
  return api.records(async db => {
    const [rotations, ideas, lengths] = await Promise.all([rotationsKey, ideasKey, lengthsKey].map(async key => (await read(db, key))?.payload));
    return { rotations: normalizeRotationGroups(rotations).map(group => showRotation(group, api.personal)), break_ideas: parseBreakIdeas(ideas),
      run_lengths: { always: [BUILT_IN_MINUTES], own: normalizeDurations(lengths) },
      ...(api.personal ? { linked_apps: showApps(await linkedApps(db, read)) } : { linked_apps_hidden: "Needs personal permission" }) };
  });
}

async function editRotation(api: TaskAccess, read: Read, args: Args) {
  only(args, ["area", "id", "expected", "name", ...Object.keys(pomodoroProperties)]);
  const id = "id" in args ? line(args.id, "id", 100) : undefined, name = "name" in args ? line(args.name, "name", MAX_NAME) : undefined;
  if (id ? typeof args.expected !== "string" : "expected" in args || !name || !("subjects" in args)) {
    throw new RecordError(id ? "Supply the current name as expected." : "A new rotation needs name and subjects, and no expected.");
  }
  if (id && !name && !hasPomodoro(args)) throw new RecordError("Supply what to change.");
  const { focus, rest, rounds } = timing(args), apps = await appsFor(api, read, args);
  const subjects = "subjects" in args ? planSubjects(args.subjects, await liveHabits(api), apps) : undefined;
  const own = id ?? crypto.randomUUID() as string;
  let saved: PomodoroRotationGroup | null = null;
  await api.records(db => save(db, read, rotationsKey, payload => {
    const stored = rows(payload), at = stored.findIndex(row => normalizeRotationGroup(row)?.id === own), before = at < 0 ? null : normalizeRotationGroup(stored[at]);
    if (id && !before) throw new RecordError("Unknown rotation. Read list_habits view run_setup.");
    // Also true for a repeat of an edit whose reply was lost: it changes nothing more.
    if (id && before!.name !== args.expected && before!.name !== name) throw new RecordError("Rotation changed. Read again before editing.");
    if (name && normalizeRotationGroups(stored).some(group => group.id !== own && plain(group.name) === plain(name))) throw new RecordError("A rotation with that name exists.");
    const old = before ? stored[at] as Args : { id: own, focus: 25, rest: 5, repeatMode: "loop" };
    const next = without({ ...old, name: name ?? old.name, focus: focus ?? old.focus, rest: rest ?? old.rest, items: subjects ? subjects(old.items) : old.items,
      ...(rounds === undefined ? {} : { repeatMode: rounds ? "cycles" : "loop", cycles: rounds || undefined }) });
    saved = normalizeRotationGroup(next);
    if (!saved) throw new RecordError("A rotation needs a name and 2–" + MAX_POMODORO_SUBJECTS + " subjects.");
    return before ? stored.map((row, index) => index === at ? next : row) : [...stored, next];
  }));
  return { rotation: showRotation(saved!, api.personal) };
}

async function addIdeas(api: TaskAccess, read: Read, args: Args) {
  only(args, ["area", "ideas"], " To change an idea, delete it with delete_task and add the new one.");
  if (!Array.isArray(args.ideas) || !args.ideas.length || args.ideas.length > 20) throw new RecordError("ideas takes 1–20 texts.");
  const wanted = args.ideas.map(text => ({ id: crypto.randomUUID() as string, text: line(text, "An idea", MAX_BREAK_IDEA_CHARS) }));
  let ideas = wanted;
  await api.records(db => save(db, read, ideasKey, payload => {
    const stored = rows(payload), before = parseBreakIdeas(stored);
    ideas = wanted.reduce((list, idea) => list.some(other => sameIdea(other.text, idea.text)) ? list : [...list, idea], before);
    return ideas.length === before.length ? payload : [...stored, ...ideas.slice(before.length)];
  }));
  return { break_ideas: ideas };
}

async function editLengths(api: TaskAccess, read: Read, args: Args) {
  only(args, ["area", "add_minutes", "remove_minutes"]);
  const [adding, removing] = (["add_minutes", "remove_minutes"] as const).map(field => {
    const value = args[field] ?? [];
    if (!Array.isArray(value) || value.length > 20) throw new RecordError(field + " takes up to 20 lengths.");
    return value.map(item => whole(item, "A length", 1, MAX_MINUTES));
  });
  if (!adding.length && !removing.length) throw new RecordError("Supply add_minutes or remove_minutes.");
  if ([...adding, ...removing].includes(BUILT_IN_MINUTES)) throw new RecordError(BUILT_IN_MINUTES + " minutes is always offered.");
  if (adding.some(length => removing.includes(length))) throw new RecordError("A length cannot be added and removed at once.");
  let own: number[] = [];
  await api.records(db => save(db, read, lengthsKey, payload => {
    const stored = rows(payload), kept = stored.filter(length => !removing.includes(length as number));
    const next = [...kept, ...new Set(adding.filter(length => !stored.includes(length)))];
    own = normalizeDurations(next);
    return payload === null && !next.length ? payload : next;
  }));
  return { run_lengths: { always: [BUILT_IN_MINUTES], own } };
}

export const editRunSetup = (api: TaskAccess, read: Read, area: typeof runAreas[number], args: Args) =>
  (area === "rotations" ? editRotation : area === "break_ideas" ? addIdeas : editLengths)(api, read, args);

/** For delete_task: where each kind is stored, and how an entry reads in the preview. */
export const deletableRuns = {
  rotations: { key: rotationsKey, warning: "The rotation is erased, with where it stopped. Its habits and their records stay.",
    list: (stored: readonly unknown[], personal: boolean) => normalizeRotationGroups(stored).map(group => showRotation(group, personal)) },
  break_ideas: { key: ideasKey, warning: "The idea is taken off the list for breaks.",
    list: (stored: readonly unknown[]) => parseBreakIdeas(stored).map(({ id, text }) => ({ id, name: text })) },
} as const;
