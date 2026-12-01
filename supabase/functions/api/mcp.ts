import { Temporal } from "@js-temporal/polyfill";
import type { Habit, HabitLog, HabitStats, Page, Project, Tag, Task, TaskCompletion, TaskTag, User } from "../../../packages/shared/types.ts";
import { DAY_KINDS, type DayKind, dayFields, dayKindOn, habitApplies, type HabitDayFields, habitKinds } from "./dayKind.ts";
import type { SupabaseConfig } from "./http.ts";
import { parseTask } from "./parser.ts";
import { instantOn, InvalidSchedule } from "./schedule.ts";

/**
 * Model Context Protocol endpoint, so an AI assistant (Claude, ChatGPT, ...) can read and change one
 * account's tasks and habits. A connection is addressed by an unguessable token in the URL path. Each
 * tool call is replayed through the REST handler with a session for the connection's owner, so the
 * same validation and row-level security apply as for the mobile app.
 */

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "Dayframe is the user's one and only to-do list, schedule and habit tracker. Use it whenever the user talks about "
  + "things to do, plans, reminders or habits, even when they do not name Dayframe: Korean requests such as \"할 일 추가해 줘\", "
  + "\"내일 3시에 치과 넣어 줘\", \"오늘 뭐 해야 돼?\", \"이거 끝냈어\", \"다음 주로 미뤄 줘\", \"운동했어\" or \"물 마셨어\" all mean this app. "
  + "In Dayframe a user's list of tasks is called 목록 (a project in the API). Dates and times are in the user's own time zone. "
  + "Call list_tasks or list_habits to get IDs before changing anything. add_task takes the user's words as they are, "
  + "in Korean or English, for example \"내일 저녁 7시 운동 매주 월수금 #건강 @외출 p1\". Deleting cannot be undone. "
  + "A routine (루틴, 하루 일과, \"출근하는 날에는 …\", \"쉬는 날에는 …\") is a set of habits, never a task: add each step with add_habit, "
  + "in the order of the day. The user's Today screen shows the habits of the kind of day it is: work (주간 근무, an ordinary day at work), "
  + "duty (24시간 근무, 당직) or rest (쉬는 날, 비번); pass days on add_habit so each kind of day shows only its own steps, and use one habit "
  + "naming several kinds for a step they share. A task without a date, and every subtask, appears only in the 목록 list and never on Today, "
  + "so do not store a routine or anything meant for today that way. set_day_type says which kind of day a date is.";

type Json = Record<string, unknown>;
type Api = (request: Request) => Promise<Response>;

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The address an assistant is given. A hosted project's functions also answer on their own host without the
 * "/functions/v1" prefix; the shorter form survives being carried to another device, where a dropped "1" or
 * "/" in that prefix sent the assistant to the gateway's 401 and into a sign-in flow that does not exist.
 */
export function connectionUrl(baseUrl: string, token: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const hosted = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(base);
  return hosted ? "https://" + hosted[1] + ".functions.supabase.co/api/mcp/" + token : base + "/functions/v1/api/mcp/" + token;
}

/** A failure the assistant should read and act on, as opposed to a protocol error. */
class ToolFailure extends Error {}

// Per function instance. A cold start signs the owner in again, which costs two requests.
const sessions = new Map<string, { token: string; expires: number }>();
// Auth keeps one sign-in link per user, so two sessions opened at once would cancel each other out.
const opening = new Map<string, Promise<string>>();
const touched = new Map<string, number>();

async function service<T>(config: SupabaseConfig, path: string, init: { method?: string; body?: Json; prefer?: string } = {}): Promise<T> {
  const response = await (config.fetch ?? fetch)(new URL(path, config.url), {
    method: init.method ?? "GET",
    headers: {
      apikey: config.serviceKey!, Authorization: "Bearer " + config.serviceKey!,
      ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init.body && JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Service request failed: " + response.status);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function findOwner(config: SupabaseConfig, token: string): Promise<string | null> {
  const rows = await service<Array<{ id: string; user_id: string }>>(config,
    "/rest/v1/mcp_connections?select=id,user_id&token_hash=eq." + await hashToken(token));
  if (!rows[0]) return null;
  const { id, user_id } = rows[0];
  if (Date.now() - (touched.get(id) ?? 0) > 600_000) {
    touched.set(id, Date.now());
    await service(config, "/rest/v1/mcp_connections?id=eq." + id,
      { method: "PATCH", body: { last_used_at: new Date().toISOString() }, prefer: "return=minimal" }).catch(() => {});
  }
  return user_id;
}

/** An access token for the connection's owner, minted through the Auth admin API. */
function ownerToken(config: SupabaseConfig, userId: string, fresh = false): Promise<string> {
  const cached = sessions.get(userId);
  if (!fresh && cached && cached.expires - Date.now() > 60_000) return Promise.resolve(cached.token);
  let pending = opening.get(userId);
  if (!pending) {
    pending = openSession(config, userId).finally(() => opening.delete(userId));
    opening.set(userId, pending);
  }
  return pending;
}

async function openSession(config: SupabaseConfig, userId: string): Promise<string> {
  const user = await service<{ email?: string }>(config, "/auth/v1/admin/users/" + userId);
  if (!user.email) throw new Error("Connection owner has no email");
  const link = await service<{ hashed_token?: string; verification_type?: string }>(config, "/auth/v1/admin/generate_link",
    { method: "POST", body: { type: "magiclink", email: user.email } });
  const verified = await (config.fetch ?? fetch)(new URL("/auth/v1/verify", config.url), {
    method: "POST", headers: { apikey: config.key, "Content-Type": "application/json" },
    body: JSON.stringify({ type: link.verification_type ?? "magiclink", token_hash: link.hashed_token }),
    signal: AbortSignal.timeout(15_000),
  });
  const session = await verified.json() as { access_token?: string; expires_in?: number };
  if (!verified.ok || !session.access_token) throw new Error("Could not open a session for the connection owner");
  sessions.set(userId, { token: session.access_token, expires: Date.now() + (session.expires_in ?? 3600) * 1000 });
  return session.access_token;
}

interface Context {
  /** One of the account's private records, the app's own synced settings; null when it was never written. */
  record<T>(key: RecordKey): Promise<T | null>;
  /** Rewrites one record from its current value, again when the app saved it in between. */
  editRecord<T>(key: RecordKey, edit: (current: T | null) => T): Promise<T>;
  call<T>(method: string, path: string, body?: Json): Promise<T>;
  all<T>(path: string): Promise<T[]>;
  timezone(): Promise<string>;
  /** The owner's profile, read once per connection. */
  me(): Promise<User>;
}

/** The records the assistant may read and write: how habits are shown, never the diary or anything else. */
type RecordKey = "dayframe-habit-meta-v1" | "dayframe-day-type-v1" | "dayframe-habit-order-v1";

function context(config: SupabaseConfig, userId: string, api: Api): Context {
  let profile: Promise<User> | undefined;
  // Read and written as the owner, like the app does: row-level security keeps it to their own rows. Every
  // write moves the revision on by one, which is how the app's devices learn that the record changed.
  const records = async (method: string, query: string, body?: Json): Promise<Response> => {
    const send = async (fresh: boolean) => (config.fetch ?? fetch)(new URL("/rest/v1/dayframe_account_records" + query, config.url), {
      method,
      headers: {
        apikey: config.key, Authorization: "Bearer " + await ownerToken(config, userId, fresh),
        ...(body ? { "Content-Type": "application/json", Prefer: "return=representation" } : {}),
      },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const response = await send(false);
    return response.status === 401 ? send(true) : response;
  };
  const readRecord = async (key: RecordKey): Promise<{ revision: number; payload: unknown }> => {
    const response = await records("GET", "?select=revision,payload&record_key=eq." + key);
    if (!response.ok) throw new Error("Record read failed: " + response.status);
    const rows = await response.json() as Array<{ revision: number; payload: unknown }>;
    return rows[0] ?? { revision: 0, payload: null };
  };
  const send = async (method: string, path: string, body: Json | undefined, fresh: boolean) => api(new Request(
    "https://dayframe.internal/api/v1/" + path, {
      method,
      headers: { Authorization: "Bearer " + await ownerToken(config, userId, fresh), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
    }));
  const self: Context = {
    async record<T>(key: RecordKey) {
      return (await readRecord(key)).payload as T | null;
    },
    async editRecord<T>(key: RecordKey, edit: (current: T | null) => T) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const { revision, payload } = await readRecord(key);
        const next = edit(payload as T | null);
        const response = revision === 0
          ? await records("POST", "", { user_id: userId, record_key: key, revision: 1, payload: next as Json })
          : await records("PATCH", "?record_key=eq." + key + "&revision=eq." + revision, { revision: revision + 1, payload: next as Json });
        // No row back means the app saved the record first: read it again and redo the change on top.
        if (response.ok && (await response.json() as unknown[]).length === 1) return next;
        if (!response.ok && response.status !== 409) throw new Error("Record write failed: " + response.status);
      }
      throw new ToolFailure("Dayframe is saving something else right now; try again in a moment");
    },
    async call<T>(method: string, path: string, body?: Json) {
      // Every path is built from validated IDs; this keeps a missed check from reaching another route.
      if (!/^[a-z-]+(?:\/[A-Za-z0-9-]+)*(?:\?[a-z_]+=[A-Za-z0-9-]+(?:&[a-z_]+=[A-Za-z0-9-]+)*)?$/.test(path)) throw new ToolFailure("Invalid reference");
      let response = await send(method, path, body, false);
      if (response.status === 401) response = await send(method, path, body, true);
      if (response.status === 204) return undefined as T;
      const payload = await response.json() as { error?: { code?: string; message?: string; fields?: string[] } };
      if (!response.ok) {
        const detail = payload.error?.fields?.length ? " (" + payload.error.fields.join("; ") + ")" : "";
        throw new ToolFailure((payload.error?.message ?? "Request failed") + detail);
      }
      return payload as T;
    },
    async all<T>(path: string) {
      const items: T[] = [];
      for (let offset: number | null = 0; offset !== null && items.length < 2000;) {
        const page: Page<T> = await self.call("GET", path + (path.includes("?") ? "&" : "?") + "limit=100&offset=" + offset);
        items.push(...page.items);
        offset = page.nextOffset;
      }
      return items;
    },
    me() {
      profile ??= self.call<User>("GET", "me");
      return profile;
    },
    async timezone() {
      return (await self.me()).timezone;
    },
  };
  return self;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const text = (value: unknown, field: string, max = 1000): string => {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new ToolFailure(field + " must be text of 1–" + max + " characters");
  return value.trim();
};
/** A habit's cadence cannot be changed later, so anything other than daily or weekly is refused rather than guessed. */
const cadence = (value: unknown): "daily" | "weekly" => {
  if (value === undefined) return "daily";
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (word === "daily" || word === "weekly") return word;
  throw new ToolFailure("cadence must be daily or weekly");
};
const identifier = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) throw new ToolFailure(field + " must be an ID returned by a list tool");
  return value.toLowerCase();
};

type HabitLook = HabitDayFields & { timeOfDay?: string; minutes?: number } & Json;
type HabitLooks = Record<string, HabitLook | undefined>;
const TIMES_OF_DAY = ["morning", "afternoon", "evening"];

/** `days` as an assistant gives it: a list of work, duty and rest. Undefined when left out; all three or none means every day. */
function dayKinds(value: unknown): DayKind[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((kind) => !DAY_KINDS.includes(kind))) {
    throw new ToolFailure("days must be a list of work, duty and rest; leave it empty for every day");
  }
  return DAY_KINDS.filter((kind) => value.includes(kind));
}

/** The part of a habit's look that the arguments change; a key set to undefined is taken away. */
function lookPatch(args: Json): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  const kinds = dayKinds(args.days);
  if (kinds) Object.assign(patch, dayFields(kinds));
  if (args.time_of_day !== undefined) {
    if (args.time_of_day !== "any" && !TIMES_OF_DAY.includes(args.time_of_day as string)) {
      throw new ToolFailure("time_of_day must be morning, afternoon, evening or any");
    }
    patch.timeOfDay = args.time_of_day === "any" ? undefined : args.time_of_day;
  }
  if (args.minutes !== undefined) {
    if (typeof args.minutes !== "number" || args.minutes < 0 || args.minutes > 1440) throw new ToolFailure("minutes must be 0–1440");
    patch.minutes = Math.floor(args.minutes) || undefined;
  }
  return Object.keys(patch).length ? patch : null;
}

function withLook(looks: HabitLooks | null, habitId: string, patch: Record<string, unknown>): HabitLooks {
  const look: Record<string, unknown> = { ...looks?.[habitId], ...patch };
  for (const key of Object.keys(look)) if (look[key] === undefined) delete look[key];
  return { ...looks, [habitId]: look as HabitLook };
}

const lookOf = (look: HabitLook | undefined) => ({
  days: habitKinds(look) ?? "every day",
  ...(look?.timeOfDay ? { time_of_day: look.timeOfDay } : {}), ...(look?.minutes ? { minutes: look.minutes } : {}),
});

function localDue(task: Pick<Task, "due_at" | "all_day" | "timezone">): string | null {
  if (!task.due_at) return null;
  const at = Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone);
  return task.all_day ? at.toPlainDate().toString() : at.toPlainDate().toString() + " " + at.toPlainTime().toString().slice(0, 5);
}

function dueStatus(task: Pick<Task, "due_at" | "timezone">): "none" | "overdue" | "today" | "upcoming" {
  if (!task.due_at) return "none";
  const date = Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone).toPlainDate();
  const order = Temporal.PlainDate.compare(date, Temporal.Now.plainDateISO(task.timezone));
  return order < 0 ? "overdue" : order === 0 ? "today" : "upcoming";
}

async function names(api: Context) {
  const [projects, tags, links] = await Promise.all([api.all<Project>("projects"), api.all<Tag>("tags"), api.all<TaskTag>("task-tags")]);
  const tagNames = new Map(tags.map((tag) => [tag.id, tag.name]));
  const byTask = new Map<string, string[]>();
  for (const link of links) byTask.set(link.task_id, [...(byTask.get(link.task_id) ?? []), tagNames.get(link.tag_id) ?? ""]);
  return { projects, tags, project: (id: string | null) => projects.find((item) => item.id === id)?.name ?? null, tagsOf: (id: string) => byTask.get(id) ?? [] };
}

function describe(task: Task, project: string | null, tags: string[]) {
  return {
    id: task.id, title: task.title, due: localDue(task), status: dueStatus(task), repeats: task.recurrence_rule, priority: "p" + task.priority,
    project, tags,
    ...(task.recurrence_mode === "completion" ? { recurrence_mode: "completion" } : {}),
    ...(task.duration_minutes ? { duration_minutes: task.duration_minutes } : {}),
    ...(task.notes ? { notes: task.notes } : {}), ...(task.parent_task_id ? { parent_task_id: task.parent_task_id } : {}),
  };
}

async function ensureProject(api: Context, name: string): Promise<Project> {
  const existing = (await api.all<Project>("projects")).find((item) => sameName(item.name, name));
  return existing ?? api.call<Project>("POST", "projects", { name });
}

/** Parses "내일 오후 3시" style text into schedule fields by lending the parser a placeholder title. */
function schedule(words: string, timezone: string) {
  const placeholder = "⁣";
  const parsed = parseTask({ text: words + " " + placeholder, timezone });
  const leftover = parsed.title.replace(placeholder, "").trim();
  if (leftover) throw new ToolFailure("Could not understand this part of the schedule: " + leftover);
  if (parsed.project || parsed.tags.length || parsed.priority !== 4) {
    throw new ToolFailure("schedule takes only dates, times and repeats; use the priority and project fields for the rest");
  }
  if (!parsed.due_at && !parsed.duration_minutes) throw new ToolFailure("No date, time or duration found in the schedule");
  return {
    ...(parsed.due_at ? {
      due_at: parsed.due_at, all_day: parsed.all_day, recurrence_rule: parsed.recurrence_rule,
      recurrence_mode: parsed.recurrence_mode,
      ...(parsed.recurrence_local_time ? { recurrence_local_time: parsed.recurrence_local_time } : {}),
    } : {}),
    ...(parsed.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
  };
}

/** Where one occurrence of a repeating task lands for a date or date and time, keeping the series' time of day if none was given. */
function occurrenceDue(task: Task, fields: { due_at: string; all_day: boolean }): string {
  if (task.all_day) {
    if (!fields.all_day) throw new ToolFailure("This repeating task has no time of day: give only a date, or a repeat to change the whole series");
    return fields.due_at;
  }
  if (!fields.all_day) return fields.due_at;
  const date = Temporal.Instant.from(fields.due_at).toZonedDateTimeISO(task.timezone).toPlainDate();
  const time = task.recurrence_local_time
    ? Temporal.PlainTime.from(task.recurrence_local_time)
    : Temporal.Instant.from(task.due_at!).toZonedDateTimeISO(task.timezone).toPlainTime();
  return instantOn(date, time, task.timezone).toInstant().toString();
}

/** The habit's entry for one date, read newest first until that date is passed. */
async function logOn(api: Context, habitId: string, date: string): Promise<HabitLog | undefined> {
  for (let offset: number | null = 0; offset !== null;) {
    const page: Page<HabitLog> = await api.call("GET", "habits/" + habitId + "/logs?limit=100&offset=" + offset);
    for (const log of page.items) {
      if (log.log_date === date) return log;
      if (log.log_date < date) return undefined;
    }
    offset = page.nextOffset;
  }
  return undefined;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
  run(api: Context, args: Json): Promise<unknown>;
}

const object = (properties: Json = {}, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const taskId = { type: "string", description: "Task ID from list_tasks" };
const habitId = { type: "string", description: "Habit ID from list_habits" };
const habitLook = {
  days: {
    type: "array", items: { type: "string", enum: ["work", "duty", "rest"] },
    description: "The kinds of day the habit shows on Today: work (주간 근무), duty (24시간 근무, 당직), rest (쉬는 날). Any day at work is [\"work\", \"duty\"]. Empty or left out: every day.",
  },
  time_of_day: { type: "string", enum: ["morning", "afternoon", "evening", "any"], description: "Where in the day it belongs" },
  minutes: { type: "integer", minimum: 0, maximum: 1440, description: "How long one sitting takes; 0 for no set length" },
};
const read = { readOnlyHint: true, openWorldHint: false } as const;
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const destroy = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

export const tools: Tool[] = [
  {
    name: "list_tasks", title: "List tasks", annotations: read,
    description: "Lists the user's open tasks (할 일, 투두, 일정): \"오늘 뭐 해야 돼?\", \"이번 주 일정\", \"밀린 거\". view: today (due today plus overdue, the default), overdue, upcoming (after today), inbox (no project), or all.",
    inputSchema: object({
      view: { type: "string", enum: ["today", "overdue", "upcoming", "inbox", "all"] },
      project: { type: "string", description: "Only tasks in the project with this name" },
      limit: { type: "integer", minimum: 1, maximum: 200 },
    }),
    async run(api, args) {
      const view = args.view === undefined ? "today" : args.view;
      if (!["today", "overdue", "upcoming", "inbox", "all"].includes(view as string)) {
        throw new ToolFailure("view must be today, overdue, upcoming, inbox or all");
      }
      const [tasks, lookup] = await Promise.all([api.all<Task>("tasks?state=open"), names(api)]);
      const wanted = typeof args.project === "string" ? lookup.projects.find((item) => sameName(item.name, args.project as string))?.id ?? "none" : null;
      const selected = tasks.filter((task) => {
        const status = dueStatus(task);
        if (wanted !== null && task.project_id !== wanted) return false;
        if (view === "today") return status === "today" || status === "overdue";
        if (view === "overdue" || view === "upcoming") return status === view;
        if (view === "inbox") return !task.project_id && !task.parent_task_id;
        return true;
      }).sort((a, b) => (a.due_at ?? "9") < (b.due_at ?? "9") ? -1 : (a.due_at ?? "9") > (b.due_at ?? "9") ? 1 : a.priority - b.priority);
      const limit = typeof args.limit === "number" ? Math.min(200, Math.max(1, Math.floor(args.limit))) : 50;
      const timezone = await api.timezone();
      return {
        today: Temporal.Now.plainDateISO(timezone).toString(), timezone, total: selected.length,
        tasks: selected.slice(0, limit).map((task) => describe(task, lookup.project(task.project_id), lookup.tagsOf(task.id))),
      };
    },
  },
  {
    name: "add_task", title: "Add a task", annotations: write,
    description: "Adds a task to the user's to-do list (할 일 추가, 일정 넣기, 리마인더, \"~해야 해\"). Adds it from natural language in Korean or English. Dates (내일, 11월 25일, next Tue), times (저녁 7시, 7pm), "
      + "repeats (매일, 매주 월수금, 매달 말일, every weekday, yearly), #project, @tag and p1–p4 are understood; the rest becomes the title. "
      + "Set parent_task_id to add a subtask. Text without a date follows the user's setting: by default it is due today, so it shows in "
      + "their Today view; include a date in the text to schedule it elsewhere.",
    inputSchema: object({
      text: { type: "string", description: "The task as the user said it" },
      notes: { type: "string", description: "Optional longer notes" },
      parent_task_id: { ...taskId, description: "Parent task ID, to create a subtask" },
    }, ["text"]),
    async run(api, args) {
      const { timezone, new_task_date } = await api.me();
      const parsed = parseTask({ text: text(args.text, "text"), timezone });
      const parent = args.parent_task_id === undefined ? null : identifier(args.parent_task_id, "parent_task_id");
      // Like the app's quick entry: an undated top-level task lands on today unless the user chose otherwise.
      if (!parsed.due_at && !parent && new_task_date !== "none") {
        Object.assign(parsed, { due_at: instantOn(Temporal.Now.plainDateISO(timezone), null, timezone).toInstant().toString(), all_day: true });
      }
      const project = parsed.project && !parent ? await ensureProject(api, parsed.project) : null;
      const siblings = (await api.all<Task>("tasks?state=open&parent_task_id=" + (parent ?? "root")))
        .filter((task) => parent || task.project_id === (project?.id ?? null));
      const created = await api.call<Task>("POST", "tasks", {
        title: parsed.title, priority: parsed.priority, timezone,
        position: siblings.reduce((max, task) => Math.max(max, task.position), 0) + 1024,
        ...(parsed.due_at ? { due_at: parsed.due_at, all_day: parsed.all_day } : {}),
        ...(parsed.recurrence_rule ? { recurrence_rule: parsed.recurrence_rule, recurrence_mode: parsed.recurrence_mode } : {}),
        ...(parsed.recurrence_local_time ? { recurrence_local_time: parsed.recurrence_local_time } : {}),
        ...(parsed.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
        ...(typeof args.notes === "string" && args.notes.trim() ? { notes: args.notes.slice(0, 10000) } : {}),
        ...(parent ? { parent_task_id: parent } : project ? { project_id: project.id } : {}),
      });
      const tags = parsed.tags.length ? await api.all<Tag>("tags") : [];
      for (const name of parsed.tags) {
        const tag = tags.find((item) => sameName(item.name, name)) ?? await api.call<Tag>("POST", "tags", { name });
        await api.call("PUT", "tasks/" + created.id + "/tags/" + tag.id);
      }
      return { added: describe(created, project?.name ?? null, parsed.tags) };
    },
  },
  {
    name: "update_task", title: "Change a task", annotations: write,
    description: "Changes a task: rename it, move it to another day (\"미뤄 줘\", \"내일로\"), set priority, notes or list. schedule takes natural language such as \"내일 오후 3시\" or \"매주 월수금 저녁 7시\" and replaces the date, time and repeat; "
      + "on a repeating task a schedule without a repeat moves only the current occurrence and keeps the repeat (and its time of day when none is given). "
      + "clear_schedule removes them. project takes a project name, or an empty string to move the task to the inbox.",
    inputSchema: object({
      task_id: taskId, title: { type: "string" }, notes: { type: "string", description: "Empty string clears the notes" },
      priority: { type: "integer", minimum: 1, maximum: 4, description: "1 is highest, 4 is the default" },
      schedule: { type: "string" }, clear_schedule: { type: "boolean" }, project: { type: "string" },
    }, ["task_id"]),
    async run(api, args) {
      const id = identifier(args.task_id, "task_id");
      // Looked up first so a wrong ID fails before a project is created for it.
      const current = await api.call<Task>("GET", "tasks/" + id);
      const patch: Json = {};
      if (args.title !== undefined) patch.title = text(args.title, "title", 500);
      if (typeof args.notes === "string") patch.notes = args.notes.trim() ? args.notes.slice(0, 10000) : null;
      if (args.priority !== undefined) {
        if (![1, 2, 3, 4].includes(args.priority as number)) throw new ToolFailure("priority must be 1, 2, 3 or 4");
        patch.priority = args.priority;
      }
      let move: Json | undefined;
      if (args.clear_schedule === true) Object.assign(patch, { due_at: null, all_day: false, recurrence_rule: null });
      else if (args.schedule !== undefined) {
        const fields = schedule(text(args.schedule, "schedule", 200), current.timezone);
        if (fields.due_at && !fields.recurrence_rule && current.recurrence_rule && !current.completed_at && current.due_at) {
          // "내일로 미뤄 줘" on a repeating task moves this occurrence only; the repeat and its time of day stay.
          move = { preserve_recurrence: true, expected_due_at: current.due_at,
            due_at: occurrenceDue(current, { due_at: fields.due_at, all_day: fields.all_day === true }) };
          if (fields.duration_minutes) patch.duration_minutes = fields.duration_minutes;
        } else Object.assign(patch, fields);
      }
      if (typeof args.project === "string") {
        Object.assign(patch, { project_id: args.project.trim() ? (await ensureProject(api, args.project)).id : null, section_id: null });
      }
      if (!move && !Object.keys(patch).length) throw new ToolFailure("Nothing to change: pass at least one field besides task_id");
      let task = move ? await api.call<Task>("PATCH", "tasks/" + id, move) : current;
      if (Object.keys(patch).length) task = await api.call<Task>("PATCH", "tasks/" + id, patch);
      const lookup = await names(api);
      return { updated: describe(task, lookup.project(task.project_id), lookup.tagsOf(task.id)) };
    },
  },
  {
    name: "complete_task", title: "Complete a task", annotations: { ...write, idempotentHint: false },
    description: "Marks a task done (\"끝냈어\", \"했어\", \"완료\"). A repeating task moves to its next date instead of closing.",
    inputSchema: object({ task_id: taskId }, ["task_id"]),
    async run(api, args) {
      const id = identifier(args.task_id, "task_id");
      const task = await api.call<Task>("GET", "tasks/" + id);
      const done = await api.call<TaskCompletion>("POST", "tasks/" + id + "/complete",
        { request_id: crypto.randomUUID(), expected_updated_at: task.updated_at });
      return done.task.completed_at ? { completed: task.title } : { completed: task.title, next_due: localDue(done.task) };
    },
  },
  {
    name: "reopen_task", title: "Reopen a task", annotations: { ...write, idempotentHint: true },
    description: "Reopens a task that was completed by mistake.",
    inputSchema: object({ task_id: taskId }, ["task_id"]),
    async run(api, args) {
      const task = await api.call<Task>("POST", "tasks/" + identifier(args.task_id, "task_id") + "/reopen");
      return { reopened: task.title };
    },
  },
  {
    name: "delete_task", title: "Delete a task", annotations: destroy,
    description: "Permanently deletes a task and all of its subtasks. This cannot be undone.",
    inputSchema: object({ task_id: taskId }, ["task_id"]),
    async run(api, args) {
      const id = identifier(args.task_id, "task_id");
      const task = await api.call<Task>("GET", "tasks/" + id);
      await api.call("DELETE", "tasks/" + id);
      return { deleted: task.title };
    },
  },
  {
    name: "move_overdue_to_today", title: "Move overdue tasks to today", annotations: { ...write, idempotentHint: true },
    description: "Moves every overdue task (밀린 할 일) to today, keeping each task's time of day.",
    inputSchema: object(),
    run: (api) => api.call<{ count: number }>("POST", "tasks/reschedule-overdue").then((result) => ({ moved: result.count })),
  },
  {
    name: "list_projects", title: "List projects and tags", annotations: read,
    description: "Lists the user's project names and tag names.",
    inputSchema: object(),
    async run(api) {
      const [projects, tags] = await Promise.all([api.all<Project>("projects"), api.all<Tag>("tags")]);
      return { projects: projects.map((item) => item.name), tags: tags.map((item) => item.name) };
    },
  },
  {
    name: "list_habits", title: "List habits", annotations: read,
    description: "Lists the user's habits (습관, 루틴) in the order Today shows them, with today's progress, the current streak, the kinds of day each belongs to "
      + "and whether it shows today. day_type is the kind of day today is (work 주간 근무, duty 24시간 근무, rest 쉬는 날).",
    inputSchema: object(),
    async run(api) {
      const [every, looks, dayType, order, timezone] = await Promise.all([
        api.all<Habit>("habits"), api.record<HabitLooks>("dayframe-habit-meta-v1"),
        api.record<{ kinds?: Record<string, DayKind> }>("dayframe-day-type-v1"), api.record<string[]>("dayframe-habit-order-v1"), api.timezone(),
      ]);
      const rank = new Map((Array.isArray(order) ? order : []).map((id, index) => [id, index]));
      // As the app lists them: the order the user (or add_habit) set, then any other habit, newest first.
      const habits = every.filter((habit) => !habit.archived_at)
        .map((habit, index) => ({ habit, index, rank: rank.get(habit.id) ?? rank.size }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.habit);
      const kindToday = dayKindOn(Temporal.Now.plainDateISO(timezone).toString(), dayType?.kinds ?? {});
      return {
        day_type: kindToday,
        habits: await Promise.all(habits.map(async (habit) => {
          const today = Temporal.Now.plainDateISO(habit.timezone).toString();
          const [logs, stats] = await Promise.all([
            api.call<Page<HabitLog>>("GET", "habits/" + habit.id + "/logs?limit=7"), api.call<HabitStats>("GET", "habits/" + habit.id + "/stats"),
          ]);
          const log = logs.items.find((item) => item.log_date === today);
          return {
            id: habit.id, name: habit.name, cadence: habit.cadence, target: habit.target_count, today,
            ...lookOf(looks?.[habit.id]), shows_today: habitApplies(looks?.[habit.id], kindToday),
            today_status: log?.status ?? "not logged", today_count: log?.count ?? 0,
            period_count: stats.current_period_count, streak: stats.current_streak, longest_streak: stats.longest_streak,
          };
        })),
      };
    },
  },
  {
    name: "add_habit", title: "Add a habit", annotations: write,
    description: "Creates a habit, which shows on the user's Today screen every day it belongs to. This is how a routine (루틴, 하루 일과) is stored: one habit per step, "
      + "added in the order of the day, with days saying which kinds of day it is for (\"출근하는 날 루틴\" is days [\"work\", \"duty\"], \"쉬는 날 루틴\" is [\"rest\"]). "
      + "cadence is daily (target_count times a day, so \"뽀모도로 3세트\" is target_count 3) or weekly (target_count days a week). cadence and target_count cannot be changed later.",
    inputSchema: object({
      name: { type: "string" }, cadence: { type: "string", enum: ["daily", "weekly"] }, target_count: { type: "integer", minimum: 1, maximum: 100 },
      ...habitLook,
    }, ["name"]),
    async run(api, args) {
      // Checked before anything is created, so a bad value does not leave a habit behind without its days.
      const patch = lookPatch(args);
      const before = await api.all<Habit>("habits");
      const habit = await api.call<Habit>("POST", "habits", {
        name: text(args.name, "name", 120), cadence: cadence(args.cadence), timezone: await api.timezone(),
        ...(typeof args.target_count === "number" ? { target_count: Math.floor(args.target_count) } : {}),
      });
      // Placed last, so the steps of a routine stay in the order they were added. Without an order of their own
      // the app lists habits newest first, which is the order the earlier ones are pinned in here.
      await api.editRecord<string[]>("dayframe-habit-order-v1", (current) => {
        const known = Array.isArray(current) ? current.filter((id) => typeof id === "string" && id !== habit.id) : [];
        const placed = new Set(known);
        return [...known, ...before.map((item) => item.id).filter((id) => !placed.has(id)), habit.id];
      });
      const looks = patch ? await api.editRecord<HabitLooks>("dayframe-habit-meta-v1", (current) => withLook(current, habit.id, patch)) : null;
      return { added: { id: habit.id, name: habit.name, cadence: habit.cadence, target: habit.target_count, ...lookOf(looks?.[habit.id]) } };
    },
  },
  {
    name: "update_habit", title: "Change a habit", annotations: { ...write, idempotentHint: true },
    description: "Renames a habit or changes the kinds of day it shows on (\"이건 쉬는 날에만\", \"출근하는 날에만 나오게\"), its time of day or its length. Only the fields given change.",
    inputSchema: object({ habit_id: habitId, name: { type: "string" }, ...habitLook }, ["habit_id"]),
    async run(api, args) {
      const id = identifier(args.habit_id, "habit_id");
      const patch = lookPatch(args);
      const name = args.name === undefined ? null : text(args.name, "name", 120);
      if (!patch && !name) throw new ToolFailure("Nothing to change: pass at least one field besides habit_id");
      let habit = await api.call<Habit>("GET", "habits/" + id);
      if (name) habit = await api.call<Habit>("PATCH", "habits/" + id, { name });
      const looks = patch ? await api.editRecord<HabitLooks>("dayframe-habit-meta-v1", (current) => withLook(current, id, patch))
        : await api.record<HabitLooks>("dayframe-habit-meta-v1");
      return { updated: { id, name: habit.name, cadence: habit.cadence, target: habit.target_count, ...lookOf(looks?.[id]) } };
    },
  },
  {
    name: "set_day_type", title: "Set the kind of day", annotations: { ...write, idempotentHint: true },
    description: "Says which kind of day a date is (\"오늘 24시간 근무야\", \"내일 쉬는 날이야\", \"오늘 출근해\"): work (주간 근무), duty (24시간 근무, 당직) or rest (쉬는 날). "
      + "Today then shows that day's habits. Until set, Monday to Friday are work, weekends rest, and the day after a duty day is rest. date is YYYY-MM-DD and defaults to today.",
    inputSchema: object({ type: { type: "string", enum: ["work", "duty", "rest"] }, date: { type: "string", description: "YYYY-MM-DD" } }, ["type"]),
    async run(api, args) {
      if (!DAY_KINDS.includes(args.type as DayKind)) throw new ToolFailure("type must be work, duty or rest");
      if (args.date !== undefined && (typeof args.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(args.date))) {
        throw new ToolFailure("date must be YYYY-MM-DD");
      }
      const date = Temporal.PlainDate.from(args.date ?? Temporal.Now.plainDateISO(await api.timezone()), { overflow: "reject" }).toString();
      await api.editRecord<{ kinds?: Record<string, DayKind>; auto?: string[] }>("dayframe-day-type-v1", (current) => {
        // The app keeps the last sixty days it was told about; the same here.
        const kept = Object.entries(current?.kinds ?? {}).filter(([day]) => day !== date).sort(([a], [b]) => a.localeCompare(b)).slice(-59);
        return { auto: [], ...current, kinds: { ...Object.fromEntries(kept), [date]: args.type as DayKind } };
      });
      return { date, day_type: args.type };
    },
  },
  {
    name: "log_habit", title: "Log a habit", annotations: { ...write, idempotentHint: false },
    description: "Records a habit (\"운동했어\", \"물 마셨어\", \"오늘 명상 건너뛸게\"): sets its entry for one day. status: completed (count sets that day's total; without count, one more is added to it), skipped, frozen (keeps the streak), "
      + "or clear to remove the entry. date is YYYY-MM-DD and defaults to today.",
    inputSchema: object({
      habit_id: habitId, status: { type: "string", enum: ["completed", "skipped", "frozen", "clear"] },
      count: { type: "integer", minimum: 1, maximum: 100 }, date: { type: "string", description: "YYYY-MM-DD" },
    }, ["habit_id"]),
    async run(api, args) {
      const id = identifier(args.habit_id, "habit_id");
      if (args.date !== undefined && (typeof args.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(args.date))) {
        throw new ToolFailure("date must be YYYY-MM-DD");
      }
      const habit = await api.call<Habit>("GET", "habits/" + id);
      const date = Temporal.PlainDate.from(args.date ?? Temporal.Now.plainDateISO(habit.timezone), { overflow: "reject" }).toString();
      const status = typeof args.status === "string" ? args.status : "completed";
      if (status === "clear") {
        await api.call("DELETE", "habits/" + id + "/logs/" + date);
        return { habit: habit.name, date, status: "cleared" };
      }
      // "물 마셨어" again means one more, not a reset of the day to one.
      const count = status !== "completed" ? undefined : typeof args.count === "number" ? Math.floor(args.count)
        : Math.min(100, ((await logOn(api, id, date))?.count ?? 0) + 1);
      const log = await api.call<HabitLog>("PUT", "habits/" + id + "/logs/" + date,
        { status, ...(count === undefined ? {} : { count }) });
      return { habit: habit.name, date: log.log_date, status: log.status, count: log.count };
    },
  },
  {
    name: "remove_habit", title: "Archive or delete a habit", annotations: destroy,
    description: "mode archive hides the habit and keeps its history. mode delete erases the habit and every entry, which cannot be undone.",
    inputSchema: object({ habit_id: habitId, mode: { type: "string", enum: ["archive", "delete"] } }, ["habit_id", "mode"]),
    async run(api, args) {
      const id = identifier(args.habit_id, "habit_id");
      const habit = await api.call<Habit>("GET", "habits/" + id);
      if (args.mode === "delete") {
        await api.call("DELETE", "habits/" + id);
        // What the app remembered about it goes too; a failure here leaves only an unused entry behind.
        await api.editRecord<HabitLooks>("dayframe-habit-meta-v1", (current) => {
          const { [id]: _gone, ...rest } = current ?? {};
          return rest;
        }).catch(() => {});
      } else if (args.mode === "archive") await api.call("PATCH", "habits/" + id, { archive: true });
      else throw new ToolFailure("mode must be archive or delete");
      return { [args.mode === "delete" ? "deleted" : "archived"]: habit.name };
    },
  },
];

interface Message { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Json }

async function dispatch(message: Message, api: () => Context): Promise<Json> {
  const fail = (code: number, reason: string) => ({ jsonrpc: "2.0", id: message.id ?? null, error: { code, message: reason } });
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") return fail(-32600, "Invalid request");
  const done = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
  switch (message.method) {
    case "initialize": {
      const requested = message.params?.protocolVersion;
      return done({
        protocolVersion: typeof requested === "string" && VERSIONS.includes(requested) ? requested : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "dayframe", title: "Dayframe", version: "1.0.0" }, instructions: INSTRUCTIONS,
      });
    }
    case "ping": return done({});
    case "tools/list": return done({ tools: tools.map(({ run: _run, ...definition }) => definition) });
    case "tools/call": {
      const tool = tools.find((item) => item.name === message.params?.name);
      if (!tool) return fail(-32602, "Unknown tool");
      try {
        // Some assistants send null for the optional arguments they leave out.
        const given = Object.entries((message.params?.arguments ?? {}) as Json).filter(([, value]) => value !== null);
        const result = await tool.run(api(), Object.fromEntries(given));
        return done({ content: [{ type: "text", text: JSON.stringify(result) }] });
      } catch (error) {
        // Bad input is reported to the assistant so it can correct itself; anything else stays generic.
        const reason = error instanceof ToolFailure || error instanceof InvalidSchedule ? error.message
          : error instanceof RangeError ? "That date or time does not exist" : "Dayframe could not complete this right now";
        return done({ content: [{ type: "text", text: reason }], isError: true });
      }
    }
    default: return fail(-32601, "Method not found");
  }
}

export async function handleMcp(request: Request, config: SupabaseConfig, token: string, api: Api, headers: Headers): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (request.method !== "POST") {
    // No server-initiated stream is offered, which the protocol signals with 405.
    return new Response(null, { status: 405, headers: { ...Object.fromEntries(headers), Allow: "POST, OPTIONS" } });
  }
  if (!config.serviceKey) return reply({ error: { code: "SERVICE_UNAVAILABLE", message: "AI connections are not configured" } }, 503);
  const owner = await findOwner(config, token);
  // 404, never 401: a 401 would send the assistant looking for a sign-in flow that does not exist.
  if (!owner) return reply({ error: { code: "NOT_FOUND", message: "Unknown or removed connection" } }, 404);

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 262_144) throw new Error("too large");
    body = JSON.parse(raw);
  } catch {
    return reply({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  let shared: Context | undefined;
  const messages = (Array.isArray(body) ? body : [body]) as Message[];
  const invalid = (id: unknown = null) => ({ jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid request" } });
  if (messages.length === 0 || messages.length > 20) return reply(invalid(), 400);
  const replies: Json[] = [];
  for (const message of messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      replies.push(invalid());
      continue;
    }
    // A reply to a request this server never made needs no answer.
    if (message.method === undefined && ("result" in message || "error" in message)) continue;
    const response = await dispatch(message, () => shared ??= context(config, owner, api));
    // Notifications carry no id and get no reply, unless they are not valid requests at all.
    if (message.id !== undefined || typeof message.method !== "string") replies.push(response);
  }
  if (!replies.length) return new Response(null, { status: 202, headers });
  return reply(Array.isArray(body) ? replies : replies[0]);
}
