import { DayError, dayKeys, type DayHabit, type DayRow, dayTransaction, equalData, readDayData } from "../../../packages/shared/dayChanges.ts";
import { type DayTypeEdit, type DayTypeProblem, editDayTypes } from "../../../packages/shared/dayTypeEdits.ts";
import { CUSTOM_DAY_KIND_ICONS, dayKindLabel, KEEP_PAST_DAYS, MAX_CUSTOM_DAY_KINDS, MAX_DAY_KIND_LABEL_CHARS, weekdayKind } from "../../../packages/shared/dayTypes.ts";
import type { Supabase } from "./http.ts";

export const dayTypeActions = ["add", "restore", "update", "reorder", "set_date", "set_weekday"] as const;
export const dayTypeFields = {
  icon: { type: "string", enum: [...CUSTOM_DAY_KIND_ICONS] },
  dates: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 62 },
  weekday: { type: "integer", minimum: 1, maximum: 7 },
};
export const dayTypeHelp = "day_types: revision is the first of revisions in get_day_types. action add (name, optional icon), restore (id work or rest), "
  + "update (id, name and/or icon, own types only), reorder (ordered_ids of own types; the rest follow), set_date (dates, day_kind or null for the usual week), "
  + "set_weekday (weekday 1 Monday to 7 Sunday, day_kind). Merge and delete have their own tools. undo_lost true: the last merge or delete can no longer be undone, tell the owner. ";

const stale = "Changed or unsupported data. Call get_day_types and use its revisions.";
const problems: Record<DayTypeProblem, string> = {
  name: "Supply a name.",
  long: "A type name has up to " + MAX_DAY_KIND_LABEL_CHARS + " characters.",
  duplicate: "A type with that name exists, or the name belongs to a built-in type.",
  limit: "There can be up to " + MAX_CUSTOM_DAY_KINDS + " own types.",
  icon: "Choose an icon: " + CUSTOM_DAY_KIND_ICONS.join(", ") + ".",
  builtin: "The built-in types work and rest keep their name, icon and place.",
  missing: "Use IDs of active types from get_day_types.",
  shown: "That built-in type is already shown.",
  order: "Supply ordered_ids: distinct IDs of own types.",
  date: "Dates are real days as YYYY-MM-DD.",
  old: "Dates more than " + KEEP_PAST_DAYS + " days ago are not kept.",
  weekday: "weekday is 1 (Monday) to 7 (Sunday).",
};
const fields: Record<string, readonly [required: string[], optional: string[]]> = {
  add: [["name"], ["icon"]], restore: [["id"], []], update: [["id"], ["name", "icon"]], reorder: [["ordered_ids"], []],
  set_date: [["dates", "day_kind"], []], set_weekday: [["weekday", "day_kind"], []],
};

function parse(args: Record<string, unknown>, today: string): DayTypeEdit {
  const allowed = typeof args.action === "string" && Object.hasOwn(fields, args.action) ? fields[args.action] : undefined;
  if (!allowed) throw new DayError("day_types takes action " + dayTypeActions.join(", ") + ".");
  const [required, optional] = allowed;
  const names = Object.keys(args).filter(name => !["area", "action", "revision"].includes(name));
  const string = (name: string) => !(name in args) || typeof args[name] === "string";
  const list = (name: string) => !(name in args) || (Array.isArray(args[name]) && args[name].length <= 62 && args[name].every(item => typeof item === "string"));
  if (!required.every(name => name in args) || !names.every(name => required.includes(name) || optional.includes(name))
    || (args.action === "update" && names.length < 2) || !["id", "name", "icon"].every(string) || !["ordered_ids", "dates"].every(list)
    || ("day_kind" in args && typeof args.day_kind !== "string" && !(args.action === "set_date" && args.day_kind === null))) {
    throw new DayError("day_types " + args.action + " takes revision, " + required.join(", ") + (optional.length ? ", optional " + optional.join(", ") : "") + ".");
  }
  const { id, name, icon, day_kind: kind } = args as Record<string, string>;
  switch (args.action as typeof dayTypeActions[number]) {
    case "add": return { action: "add", name, icon, newId: "c_" + crypto.randomUUID().slice(0, 8) };
    case "restore": return { action: "restore", id };
    case "update": return { action: "update", id, name, icon };
    case "reorder": return { action: "reorder", orderedIds: args.ordered_ids as string[] };
    case "set_date": return { action: "set_date", dates: args.dates as string[], kind, today };
    case "set_weekday": return { action: "set_weekday", weekday: args.weekday as number, kind };
  }
}

type Read = (db: Supabase, key: string) => Promise<DayRow>;

const undoable = (rows: DayRow[], habits: DayHabit[]) => {
  try {
    dayTransaction(rows, habits, "undo");
    return true;
  } catch {
    return false;
  }
};

/** One change to the calendar record alone, written like a phone's own edit: a newer revision wins and is reported. */
export async function editDayTypeRecord(db: Supabase, read: Read, habits: DayHabit[], today: string, args: Record<string, unknown>) {
  const edit = parse(args, today);
  const found = await db.rest<({ record_key: string } & NonNullable<DayRow>)[]>("dayframe_account_records", {
    select: "record_key,revision,payload", record_key: "in.(" + dayKeys.join(",") + ")",
  });
  const rows = dayKeys.map(key => found.find(row => row.record_key === key));
  const revision = rows[0]?.revision ?? 0;
  if (!Number.isSafeInteger(args.revision) || args.revision !== revision) throw new DayError(stale);
  // Refuses a record with fields this version does not know, before anything could drop them.
  const { calendar } = readDayData(rows[0]?.payload, rows[1]?.payload);
  const result = editDayTypes(calendar, edit);
  if ("problem" in result) throw new DayError(problems[result.problem]);
  const { state, id, restored, weekdays } = result;
  const revisions = rows.map(row => row?.revision ?? 0);
  const label = (kind: string) => dayKindLabel(kind, state.custom, state.hiddenBuiltins);
  const answer = {
    ...(id && { type: { id, label: label(id) } }), ...(restored && { restored }),
    // Adding, restoring or hiding can move weekdays nobody set by hand.
    ...(weekdays.length && { weekdays_changed: weekdays.map(weekday => {
      const kind = weekdayKind(weekday, state.week, state.custom, state.hiddenBuiltins);
      return { weekday, id: kind, label: label(kind) };
    }) }),
  };
  if (equalData(state, calendar)) return { changed: false, revisions, ...answer };
  const [key] = dayKeys;
  const written = await db.rest<NonNullable<DayRow>[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision, value: state }] });
  const saved = written[0] ?? await read(db, key);
  if (saved?.revision !== revision + 1 || !equalData(saved.payload, state)) throw new DayError(stale);
  const undoLost = undoable(rows, habits) && !undoable([saved, rows[1], rows[2]], habits);
  return { changed: true, revisions: [saved.revision, ...revisions.slice(1)], ...answer, ...(undoLost && { undo_lost: true }) };
}
