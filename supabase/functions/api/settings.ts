import {
  editSettings, PHONE_ONLY_SETTINGS, readPhoneOnly, readSettings, SETTING_NAMES, SETTING_TAKES, type SettingName, type SettingProblem,
  type Settings,
} from "../../../packages/shared/accountSettings.ts";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { decodeRemote, preferencePatch, safeFields } from "../../../packages/shared/preferenceFields.ts";
import type { NewTaskDate, Project, User } from "../../../packages/shared/types.ts";
import type { Supabase } from "./http.ts";

// App settings that sync with the account. They live in the owner's auth metadata, one field per setting with its own
// revision, exactly as the phones write them, so a phone takes a change made here like one from another phone.
type Args = Record<string, unknown>;
export interface SettingsAccess {
  me(): Promise<User>;
  setNewTaskDate(value: NewTaskDate): Promise<User>;
  projects(): Promise<Project[]>;
}

const stale = "Settings changed since you read them. Read get_personal_record settings again before editing.";
const newTaskDates: readonly unknown[] = ["today", "none"];

const problems: Record<Exclude<SettingProblem["reason"], "value">, string> = {
  same_swipe: "The two left-swipe buttons cannot do the same thing.",
  hidden_start: "The app cannot open on a hidden tab. Show it first or in the same edit.",
  window: "The planning window needs its end at least 60 minutes after its start.",
};

const synced = async (db: Supabase) => safeFields((await db.user()).user_metadata);

async function versionOf(settings: Settings, newTaskDate: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify([settings, newTaskDate]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest.slice(0, 8)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function nonce() {
  return crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0");
}

export async function settingsRecord(db: Supabase, args: Args, edit: boolean, access: SettingsAccess) {
  const area = "settings";
  if (Object.keys(args).some(key => key !== "area" && !(edit && ["settings", "expected"].includes(key)))) {
    throw new RecordError(edit ? "Supply only expected and settings." : "settings takes no other fields.");
  }
  const [remote, me] = await Promise.all([synced(db), access.me()]);
  const { values } = decodeRemote(remote);
  const before = readSettings(values);
  const version = await versionOf(before, me.new_task_date);
  if (!edit) {
    return { area, version, settings: { new_task_date: me.new_task_date, ...before },
      takes: { new_task_date: { values: newTaskDates }, ...SETTING_TAKES },
      phone_only: readPhoneOnly(values) };
  }

  const wanted = args.settings;
  if (typeof args.expected !== "string" || !wanted || typeof wanted !== "object" || Array.isArray(wanted) || !Object.keys(wanted).length) {
    throw new RecordError("Supply expected (version from get_personal_record settings) and settings with at least one entry.");
  }
  const { new_task_date: taskDate, ...changes } = wanted as Args;
  for (const name of Object.keys(changes)) {
    if (Object.hasOwn(PHONE_ONLY_SETTINGS, name)) throw new RecordError(name + " can only be changed on the phone.");
    if (!(SETTING_NAMES as string[]).includes(name)) throw new RecordError("Unknown setting " + name + ". Use the names from get_personal_record settings.");
  }
  if (taskDate !== undefined) {
    if (!newTaskDates.includes(taskDate)) throw new RecordError('new_task_date takes "today" or "none".');
    // It is kept with the profile, not with the other settings, so the two cannot be saved as one.
    if (Object.keys(changes).length) throw new RecordError("Send new_task_date in an edit of its own.");
    if (me.new_task_date === taskDate) return { area, version, changed: {} };
    if (args.expected !== version) throw new RecordError(stale);
    const saved = await access.setNewTaskDate(taskDate as NewTaskDate);
    if (saved.new_task_date !== taskDate) throw new RecordError(stale);
    return { area, version: await versionOf(before, taskDate), changed: { new_task_date: taskDate } };
  }

  const result = editSettings(values, changes as Partial<Record<SettingName, unknown>>);
  if ("problem" in result) {
    const { name, reason } = result.problem;
    throw new RecordError(reason === "value" ? name + " takes " + JSON.stringify(SETTING_TAKES[name]) : problems[reason]);
  }
  const { fields } = result;
  // Also the answer to a repeat of an edit whose reply was lost.
  if (!Object.keys(fields).length) return { area, version, changed: {} };
  if (args.expected !== version) throw new RecordError(stale);
  const list = changes.quick_add_default_project;
  if (typeof list === "string" && !(await access.projects()).some(project => project.id === list)) {
    throw new RecordError("quick_add_default_project takes a list ID from list_projects, or null.");
  }

  const patch = preferencePatch({ values: fields, pending: fields, revisions: {}, migrating: false }, remote, nonce());
  let failure: unknown;
  await db.updateUser(patch).catch(error => { failure = error; });
  // The account service reports no conflict, and a lost reply may still have been saved, so what is stored now decides.
  const stored = await synced(db);
  if (!Object.entries(patch).every(([key, value]) => stored[key] === value)) throw failure ?? new RecordError(stale);
  const after = readSettings(decodeRemote(stored).values);
  return { area, version: await versionOf(after, me.new_task_date), changed: Object.fromEntries(
    Object.entries(after).filter(([name, value]) => !equalData(value, before[name as SettingName]))) };
}
