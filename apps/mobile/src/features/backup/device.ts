import { meditationKey, readMeditation } from '../meditation/state.ts';
import { parseTaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';
import { parseRecordDate } from '../../../../../packages/shared/recordDate.ts';
import {
  addFeedbackCopies, cleanFeedbackText, cleanFeedbacks, feedbackDomain, parseFeedback,
} from '../../../../../packages/shared/scheduleFeedback.ts';
import { cleanLines, importLineDay, parseLineDay, resolutionLinesKey } from '../../../../../packages/shared/resolutionLines.ts';
import { emptySteps, isStepKey, readSteps, unionSteps } from '../../../../../packages/shared/habitSteps.ts';
import { MAX_MESSAGES_PER_ROOM, MAX_ROOMS, parseAskChatState } from '../ai/askChatModel.ts';
import { currentModel } from '../ai/models.ts';
import { normalizeHabitDays, normalizeWeekdays, parseDayTypeState, parsePastSchedules } from '../dayType/model.ts';
import { parseDiaryMap, parseMistakeStoreState } from '../diary/model.ts';
import { importRewriteDay, parseRewriteDay, parseRewriteMap } from '../diary/rewrite.ts';
import { isDiaryView } from '../diary/sections.ts';
import { memoCopies, mergeWeeklyMemo, parseWeeklyMemo, parseWeeklyMemos } from '../diary/weeklyMemo.ts';
import { normalizeFocusPrefs } from '../focus/model.ts';
import { isGrowthKey, readPage } from '../growth/model.ts';
import { exportPages, importPage, type Book } from '../growth/state.ts';
import { importSteps, type StepBook } from '../habitSteps/state.ts';
import { activeResolutionKey, INSIGHT_EXTRAS, insightExtras, parseInsights, parseSelection } from '../insights/model.ts';
import { exportNotes, importNotes, isNoteKey, type NoteBook, readNote } from '../notes/state.ts';
import { isPlanningDraftKey, isPlanningExtraKey, readPlanningDraft, readPlanningExtra } from '../planning/extras.ts';
import { isPlanningKey, readPlanning } from '../planning/state.ts';
import { isEbookKey, readEbook } from '../reading/ebook.ts';
import { isReadingKey, readReading } from '../reading/state.ts';
import { cleanReminder } from '../reminders/lead.ts';
import { isReminderTime } from '../reminders/plan.ts';
import { normalizeDurations, normalizePomodoro } from '../routineRun/durations.ts';
import { normalizePomodoroProgress } from '../routineRun/pomodoroProgressModel.ts';
import { normalizeRotationGroups } from '../routineRun/rotationsModel.ts';
import { isAccentId, MODE_LABELS } from '../settings/palettes.ts';
import { joinPreference, splitPreference } from '../settings/preferenceFields.ts';
import { normalizePersonalPrefs } from '../settings/prefs.ts';
import { resumeTab, storedTabs } from '../settings/tabBar.ts';
import { parseRest } from '../workout/register.ts';
import { exportWorkouts, importWorkout, isWorkoutKey, readWorkout, type WorkoutBook } from '../workout/state.ts';
import { checkedProgramBackup, isProgramBackupKey, programBackupChanges } from '../workout/program/backup.ts';
import { exportSkin, importSkin, isSkinKey, readSkin, type SkinBook } from '../skin/state.ts';
import { askChatKey, diaryKey, type Json, legacyMemoCopiesKey, mistakeMemoKey, rewriteKey, same, weeklyMemoKey } from '../sync/records.ts';
import { parseDismissedCompletions } from '../tasks/dismissedCompletionsModel.ts';
import { MAX_MIT_COUNT, normalizeDailyFocus } from '../tasks/mit.ts';
import { parseSavedFilters } from '../tasks/savedFiltersLogic.ts';

type Device = Record<string, string>;
type Row = Record<string, Json>;
const object = (v: Json): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: Json) => typeof v === 'string';
const strings = (v: Json) => Array.isArray(v) ? v.filter(text) : [];
const validId = (id: string) => !!id && !Object.hasOwn(Object.prototype, id) && id !== 'prototype' && !id.includes('://');
const day = /^\d{4}-\d{2}-\d{2}$/;

// Explicit file boundary, separate from account sync. Adding a new store must never opt it
// into a plaintext backup. The bucket has its own owner-checked section outside device.
const plain: Record<string, (raw: string) => boolean> = {
  'dayframe-theme': raw => Object.hasOwn(MODE_LABELS, raw),
  'dayframe-accent': isAccentId,
  'dayframe-haptics-enabled': raw => raw === '1' || raw === '0',
  'dayframe-today-view': raw => ['list', 'timeline', 'matrix'].includes(raw),
  'dayframe-today-sort': raw => ['schedule', 'smart', 'priority', 'manual'].includes(raw),
  'dayframe-today-group': raw => ['none', 'project', 'time', 'priority'].includes(raw),
  'dayframe-today-done': raw => ['open', 'closed'].includes(raw),
  'dayframe-upcoming-view': raw => ['week', 'month', 'year'].includes(raw),
  'dayframe-list-scope': raw => /^[\w:-]{1,128}$/.test(raw) && validId(raw),
  'dayframe-list-sort': raw => ['manual', 'smart', 'schedule', 'priority', 'title'].includes(raw),
  'dayframe-list-done-window': raw => ['today', '3', '7', '30', 'all'].includes(raw),
  'dayframe-matrix-scope': raw => raw === 'near' || raw === 'all',
  'dayframe-matrix-collapsed': raw => raw === '' || /^q[1-4](,q[1-4]){0,3}$/.test(raw),
  'dayframe-diary-section': isDiaryView,
  'dayframe-diary-observed-from': raw => raw === '' || !!parseRecordDate(raw),
  'dayframe-workout-rest': raw => /^\d{1,5}$/.test(raw) && String(parseRest(raw)) === raw,
  'dayframe-last-tab-v1': raw => !!resumeTab(raw),
  'dayframe-onboarding-dismissed-v1': raw => raw === '1',
};

const preferences: Record<string, (row: Row) => object> = {
  'dayframe-personal-prefs-v1': v => ({ ...normalizePersonalPrefs(v), ...(v.startupTab === 'skin' && { startupTab: 'skin' }) }),
  'dayframe-tab-bar-v1': v => ({
    order: storedTabs(v.order), hidden: storedTabs(v.hidden),
    workoutHidden: typeof v.workoutHidden === 'boolean' ? v.workoutHidden : undefined,
    skinHidden: typeof v.skinHidden === 'boolean' ? v.skinHidden : undefined,
    growthHidden: typeof v.growthHidden === 'boolean' ? v.growthHidden : undefined,
  }),
  'dayframe-focus-prefs': normalizeFocusPrefs,
  'dayframe-ai-prefs-v1': v => ({
    model: currentModel(v.model) && v.model, // as saved: an older one is read as its successor
    dayStart: typeof v.dayStart === 'number' ? v.dayStart : undefined,
    dayEnd: typeof v.dayEnd === 'number' ? v.dayEnd : undefined,
  }),
  'dayframe-reminder-settings': v => ({
    enabled: typeof v.enabled === 'boolean' ? v.enabled : undefined,
    leadMinutes: typeof v.leadMinutes === 'number' ? v.leadMinutes : undefined,
    allDayHour: typeof v.allDayHour === 'number' || v.allDayHour === null ? v.allDayHour : undefined,
    briefingHour: typeof v.briefingHour === 'number' || v.briefingHour === null ? v.briefingHour : undefined,
  }),
};

function keyed(value: Json, clean: (item: Json) => unknown) {
  if (!object(value)) return undefined;
  const result: Record<string, unknown> = {};
  for (const [id, item] of Object.entries(value)) {
    if (!validId(id)) continue;
    const row = clean(item);
    if (row !== undefined) result[id] = row;
  }
  return result;
}

function pick(row: Row, names: string[]) {
  return Object.fromEntries(names.filter(k => text(row[k])).map(k => [k, row[k]]));
}

// A habit, a Pomodoro subject and a saved rotation can each launch an installed app.
// Preserve the schedule and subject names, without transferring Android package bindings.
const subject = (item: { name: string; minutes?: number; habitId?: string }) =>
  ({ name: item.name, minutes: item.minutes, habitId: item.habitId });

function habit(v: Json) {
  if (!object(v)) return;
  const step = normalizePomodoro(v.pomodoro), past = parsePastSchedules(v.pastSchedules);
  const fields = {
    ...pick(v, ['after', 'emoji', 'color', 'quote']),
    timeOfDay: text(v.timeOfDay) && ['morning', 'afternoon', 'evening', 'anytime'].includes(v.timeOfDay) ? v.timeOfDay : undefined,
    priority: v.priority === 1 || v.priority === 2 || v.priority === 3 || v.priority === 4 ? v.priority : undefined,
    days: normalizeHabitDays(v.days), weekdays: normalizeWeekdays(v.weekdays), pastSchedules: past.length ? past : undefined,
    minutes: typeof v.minutes === 'number' && v.minutes > 0 && v.minutes <= 480 ? v.minutes : undefined,
    pomodoro: step ? { ...step, subjects: step.subjects?.map(subject) } : undefined,
  };
  return Object.values(fields).some(value => value !== undefined) ? fields : undefined;
}

function review(v: Row) {
  const r = v.review;
  if (!object(r) || !text(r.headline) || !object(v.range) || !object(v.usage) || !currentModel(v.model)) return;
  return {
    ...pick(v, ['createdAt', 'model']), range: pick(v.range, ['from', 'to']),
    usage: { input: Number(v.usage.input) || 0, output: Number(v.usage.output) || 0 },
    review: {
      headline: r.headline, wins: strings(r.wins), slipped: strings(r.slipped), patterns: strings(r.patterns),
      suggestions: Array.isArray(r.suggestions) ? r.suggestions.filter(object).filter(s => text(s.title))
        .map(s => ({ title: s.title, asTask: s.asTask === true })) : [],
    },
  };
}

const notes: Record<string, (raw: string) => object | undefined> = {
  [diaryKey]: raw => {
    const diary = parseDiaryMap(raw);
    return Object.keys(diary).length ? diary : undefined;
  },
  [weeklyMemoKey]: raw => {
    const map = parseWeeklyMemos(raw);
    return Object.keys(map).length ? map : undefined;
  },
  [feedbackDomain]: raw => {
    const map = cleanFeedbacks(JSON.parse(raw));
    return Object.keys(map).length ? map : undefined;
  },
  [resolutionLinesKey]: raw => {
    const map = cleanLines(JSON.parse(raw));
    return Object.keys(map).length ? map : undefined;
  },
  [rewriteKey]: raw => {
    const rewrites = parseRewriteMap(raw);
    return Object.keys(rewrites).length ? rewrites : undefined;
  },
  'dayframe-mistake-notes-v1': raw => {
    const state = parseMistakeStoreState(raw);
    return state.entries.length || Object.keys(state.reviews).length ? state : undefined;
  },
};

const maps: Record<string, (v: Row, raw: string) => object | undefined> = {
  [activeResolutionKey]: v => parseSelection(v) ?? undefined,
  'dayframe-habit-meta-v1': v => keyed(v, habit),
  'dayframe-project-meta-v1': v => keyed(v, item => object(item) ? {
    ...pick(item, ['color', 'icon']),
    ...Object.fromEntries(['checklistMode', 'pinned', 'showProgress', 'checkOnlyDefault'].filter(k => typeof item[k] === 'boolean').map(k => [k, item[k]])),
  } : undefined),
  'dayframe-task-links-v1': v => keyed(v, link => object(link) && (link.kind === 'task' || link.kind === 'habit') && text(link.id)
    ? { kind: link.kind, id: link.id } : undefined),
  'dayframe-task-pomodoro-v1': v => keyed(v, parseTaskPomo),
  'dayframe-reminder-overrides': v => ({
    tasks: keyed(v.tasks, cleanReminder), habits: keyed(v.habits, t => isReminderTime(t) ? t : undefined),
    rewriteTime: v.rewriteTime === null || isReminderTime(v.rewriteTime) ? v.rewriteTime : undefined,
  }),
  'dayframe-focus-meta-v1': v => {
    const modes = keyed(v.modes, m => text(m) && ['pomodoro', 'timer', 'stopwatch'].includes(m) ? m : undefined);
    return modes && Object.keys(modes).length ? { modes } : undefined;
  },
  'dayframe-ai-review-v1': review,
  'dayframe-daily-focus-v1': v => normalizeDailyFocus(v),
  'dayframe-today-folded': v => text(v.date) && day.test(v.date) ? { date: v.date, keys: strings(v.keys) } : undefined,
  'dayframe-pomodoro-progress-v1': v => normalizePomodoroProgress(v),
  // An auto marker authorizes releasing a frozen log. An imported file cannot claim that ownership.
  'dayframe-day-type-v1': (_, raw) => ({ ...parseDayTypeState(raw), auto: [] }),
};

const lists: Record<string, (v: Json[], raw: string) => unknown[]> = {
  [legacyMemoCopiesKey]: v => memoCopies(v),
  'dayframe-habit-order-v1': strings,
  'dayframe-today-order-v1': strings,
  'dayframe-recent-searches-v1': v => strings(v).slice(0, 10),
  'dayframe-dismissed-completions-v1': parseDismissedCompletions,
  'dayframe-routine-durations-v1': normalizeDurations,
  'dayframe-pomodoro-rotations-v1': v => normalizeRotationGroups(v).map(g => ({ ...g, items: g.items.map(subject) })),
  'dayframe-saved-filters-v1': (_, raw) => parseSavedFilters(raw),
  'dayframe-insights-v1': (_, raw) => parseInsights(raw).map(({ id, kind, text, createdAt, pinned, ...rest }) =>
    ({ id, kind, text, createdAt, ...(pinned === true ? { pinned } : {}), ...insightExtras(rest) })),
  'dayframe-break-ideas-v1': v => v.filter(object).filter(item => text(item.id) && text(item.text)).map(item => pick(item, ['id', 'text'])),
  'dayframe-checklist-templates': v => v.filter(object).filter(t => text(t.id) && text(t.title) && Array.isArray(t.items)).map(t => ({
    ...pick(t, ['id', 'title', 'icon', 'notes']), items: strings(t.items), tags: Array.isArray(t.tags) ? strings(t.tags) : undefined,
    priority: typeof t.priority === 'number' ? t.priority : undefined,
    defaultDurationMinutes: typeof t.defaultDurationMinutes === 'number' ? t.defaultDurationMinutes : undefined,
  })),
};

export function transferableDeviceKey(key: string): boolean {
  return key === meditationKey || key === askChatKey || key === mistakeMemoKey || [plain, preferences, notes, maps, lists].some(group => Object.hasOwn(group, key));
}

const INSIGHTS_KEY = 'dayframe-insights-v1';
/** Checked by the server letter by letter: one it refuses, in a text or an ID, would hold up every sync. */
const written = new Set([INSIGHTS_KEY, activeResolutionKey, resolutionLinesKey]);

function sanitize(key: string, raw: string): string | null | undefined {
  if (written.has(key)) raw = JSON.stringify(JSON.parse(raw, (_, value) => text(value) ? cleanFeedbackText(value) : value));
  if (plain[key]) return plain[key](raw) ? raw : null;
  // Avoid a second whole-map parse of the largest values.
  if (notes[key]) return JSON.stringify(notes[key](raw));
  const value: Json = JSON.parse(raw);
  if (key === mistakeMemoKey) return text(value) ? raw : null;
  if (key === askChatKey && (Array.isArray(value) || (object(value) && value.version === 2 && Array.isArray(value.rooms)))) {
    return JSON.stringify(parseAskChatState(raw));
  }
  if (lists[key] && Array.isArray(value)) return JSON.stringify(append([], lists[key](value, raw) as Json[]));
  if (!object(value)) return null;
  if (maps[key]) {
    const clean = maps[key](value, raw);
    return clean && Object.values(clean).some(v => v !== undefined) ? JSON.stringify(clean) : undefined;
  }
  if (preferences[key]) {
    // Keep only fields the account preferences store can actually write. In particular
    // never fill a missing preference from this version's defaults during a transfer.
    const fields = Object.entries(preferences[key](value)).filter(([k, v]) => Object.hasOwn(value, k) && same(v, value[k])
      && (k !== 'quickAddDefaultProjectId' || v === null || (text(v) && validId(v))));
    return joinPreference(key, splitPreference(key, JSON.stringify(Object.fromEntries(fields))));
  }
}

export function sanitizeDevice(device: Device): Device {
  const kept: Device = checkedProgramBackup(device);
  for (const [key, raw] of Object.entries(device)) {
    if (key === meditationKey) {
      try { kept[key] = JSON.stringify(readMeditation(key, JSON.parse(raw))); } catch { /* Skip newer formats. */ }
      continue;
    }
    if (isPlanningKey(key)) {
      kept[key] = JSON.stringify(readPlanning(key, JSON.parse(raw)));
      continue;
    }
    if (isPlanningExtraKey(key)) {
      // A newer page this version can't read is left out, never the whole file.
      try {
        const page = isPlanningDraftKey(key) ? readPlanningDraft(key, JSON.parse(raw)) : readPlanningExtra(key, JSON.parse(raw));
        kept[key] = JSON.stringify(page);
      } catch { /* Skip it. */ }
      continue;
    }
    if (isStepKey(key)) {
      kept[key] = JSON.stringify(readSteps(key, JSON.parse(raw)));
      continue;
    }
    if (isReadingKey(key)) {
      kept[key] = JSON.stringify(readReading(key, JSON.parse(raw)));
      continue;
    }
    if (isEbookKey(key)) {
      // Only a note beside the bookmark. One this version can't read never blocks the file.
      try { kept[key] = JSON.stringify(readEbook(key, JSON.parse(raw))); } catch { /* Skip it. */ }
      continue;
    }
    if (isNoteKey(key)) {
      // One note this version can't read is left out, never the whole file. `validateBackup` reports it.
      try {
        const page = readNote(key, JSON.parse(raw));
        if (!page.purged) kept[key] = JSON.stringify(page);
      } catch { /* Skip it. */ }
      continue;
    }
    if (isProgramBackupKey(key)) continue;
    if (isWorkoutKey(key)) {
      kept[key] = JSON.stringify(readWorkout(key, JSON.parse(raw)));
      continue;
    }
    if (isSkinKey(key)) {
      kept[key] = JSON.stringify(readSkin(key, JSON.parse(raw)));
      continue;
    }
    if (isGrowthKey(key)) {
      kept[key] = JSON.stringify(readPage(key, JSON.parse(raw)));
      continue;
    }
    if (!transferableDeviceKey(key) || typeof raw !== 'string') continue;
    try {
      const value = sanitize(key, raw);
      if (value != null) kept[key] = value;
    } catch { /* An unreadable row cannot displace any stored values. */ }
  }
  return kept;
}

// File import is additive. Unlike a live sync exchange, the file has no common
// base revision and cannot replace a row, remove an ID or reorder local items.
function append(local: Json[], incoming: Json[], limit = Infinity): Json[] {
  const id = (item: Json) => object(item) ? item.id : item;
  const seen = new Set(local.map(id));
  const result = [...local];
  for (const item of incoming) {
    if (result.length >= limit) break;
    if (seen.has(id(item))) continue;
    seen.add(id(item));
    result.push(item);
  }
  return result;
}

/** `row` says all that `item` does, as the same kind. */
const holds = (row: Json | undefined, item: Row): row is Row =>
  row !== undefined && object(row) && row.kind === item.kind && row.text === item.text && INSIGHT_EXTRAS.every(name => !item[name] || row[name] === item[name]);

/** The file's 다짐 that got another ID here, because its own says something else on this phone. */
function movedInsights(here: string | undefined, file: string | undefined): Map<Json, string> {
  try {
    const incoming = (JSON.parse(file ?? '[]') as Json[]).filter(object), result = importInsights(JSON.parse(here ?? '[]') as Json[], incoming);
    const byId = new Map(result.map(row => [object(row) ? row.id : null, row]));
    return new Map(incoming.flatMap(item => {
      const at = holds(byId.get(item.id), item) ? undefined : result.find(row => holds(row, item));
      return at !== undefined && object(at) ? [[item.id, String(at.id)]] : [];
    }));
  } catch { return new Map(); }
}

/**
 * A 깨달음 that is here and in the file: what was not written here is filled in. Words or a kind that differ stay as they are, and
 * the file's stand beside them as an entry of their own, the same one each time.
 */
function importInsights(local: Json[], incoming: Json[]): Json[] {
  const result = [...local];
  for (const item of incoming.filter(object)) {
    const at = result.findIndex(row => object(row) && row.id === item.id), here = result[at];
    if (!object(here)) result.push(item);
    else if (here.kind === item.kind && here.text === item.text && INSIGHT_EXTRAS.every(name => !here[name] || !item[name] || here[name] === item[name])) {
      const fill = INSIGHT_EXTRAS.filter(name => !here[name] && item[name]);
      if (fill.length) result[at] = { ...here, ...Object.fromEntries(fill.map(name => [name, item[name]])) };
    } else if (!result.some(row => holds(row, item))) {
      const { pinned: _pinned, ...copy } = item;
      let id = 'file-' + String(item.id);
      while (result.some(row => object(row) && row.id === id)) id += '-2';
      result.push({ ...copy, id });
    }
  }
  return result;
}

function mergeRows(key: string, local: Json, incoming: Json): Json {
  if (key === INSIGHTS_KEY && Array.isArray(local) && Array.isArray(incoming)) return importInsights(local, incoming);
  if (Array.isArray(local) && Array.isArray(incoming)) {
    const limit = key === 'dayframe-recent-searches-v1' ? 10 : key === 'dayframe-dismissed-completions-v1' ? 500 : Infinity;
    return append(local, incoming, limit);
  }
  if (!object(local) || !object(incoming) || key === 'dayframe-ai-review-v1') return local;
  if (preferences[key]) return { ...incoming, ...local };
  if (key === askChatKey) {
    if (local.version !== 2 || !Array.isArray(local.rooms) || !Array.isArray(incoming.rooms)) return local;
    const rooms = new Map(incoming.rooms.filter(object).map(room => [room.id, room]));
    const kept = local.rooms.map(room => {
      if (!object(room) || !Array.isArray(room.messages)) return room;
      const messages = rooms.get(room.id)?.messages;
      return Array.isArray(messages) ? { ...room, messages: append(room.messages, messages, MAX_MESSAGES_PER_ROOM) } : room;
    });
    return { ...local, rooms: append(kept, incoming.rooms, MAX_ROOMS) };
  }
  if (['dayframe-daily-focus-v1', 'dayframe-today-folded', 'dayframe-pomodoro-progress-v1'].includes(key)
    && local.date !== incoming.date) return local;

  const merged = { ...local };
  for (const [id, next] of Object.entries(incoming)) {
    const prior = local[id];
    if (key === resolutionLinesKey) {
      const here = prior === undefined ? { edits: [] } : parseLineDay(id, prior), there = parseLineDay(id, next);
      if (here && there) merged[id] = importLineDay(here, there) as unknown as Json;
      continue;
    }
    if (key === 'dayframe-day-type-v1' && id === 'hiddenBuiltins') continue;
    if (!Object.hasOwn(local, id)) {
      // Parsers add empty containers to legacy rows, e.g. reviews or eveningIds.
      // Importing the same data back should not dirty those stores.
      if (Array.isArray(next) ? !next.length : object(next) && !Object.keys(next).length) continue;
      merged[id] = next;
    } else if (key === weeklyMemoKey) {
      const here = parseWeeklyMemo(id, prior);
      const there = parseWeeklyMemo(id, next);
      if (here && there) merged[id] = mergeWeeklyMemo(here, there);
    } else if (key === feedbackDomain) {
      // The file's text joins the copies. It never replaces a text, a clear or a copy kept here.
      const here = parseFeedback(id, prior), there = parseFeedback(id, next);
      if (here && there) merged[id] = addFeedbackCopies(here, [...there.otherTexts ?? [], there.content]);
    } else if (key === rewriteKey) {
      const here = parseRewriteDay(id, prior);
      const there = parseRewriteDay(id, next);
      if (here && there && object(prior)) {
        const combined = importRewriteDay(here, there);
        if (!same(here, combined)) {
          // Preserve unknown local fields and absent legacy timestamps on an unchanged first entry.
          if ('original' in here && 'original' in combined && here.id === combined.id) {
            const { more, otherVersions, deletedIds, happiness } = combined;
            merged[id] = { ...prior, ...(more && { more }), ...(otherVersions && { otherVersions }),
              ...(deletedIds && { deletedIds }), ...(happiness && { happiness }) };
          } else merged[id] = combined;
        }
      }
    } else if (key === diaryKey && object(prior) && object(next)) {
      const otherTexts = new Set([...strings(prior.otherTexts), ...strings(next.otherTexts)]);
      if (text(next.content) && next.content.trim()) otherTexts.add(next.content);
      if (text(prior.content)) otherTexts.delete(prior.content);
      if (otherTexts.size) merged[id] = { ...prior, otherTexts: [...otherTexts] };
    } else if (Array.isArray(prior) && Array.isArray(next)) {
      merged[id] = append(prior, next, id === 'mitIds' ? MAX_MIT_COUNT : Infinity);
    } else if (object(prior) && object(next) && key !== 'dayframe-task-links-v1' && key !== 'dayframe-task-pomodoro-v1') {
      // Keys such as reminders store their ID maps one level deeper (tasks, habits).
      const fields = { ...next, ...prior };
      if (key === 'dayframe-habit-meta-v1') {
        // Adding a competing mode would change what the local habit actually does,
        // even though neither side wrote to the same field.
        for (const group of [['minutes', 'pomodoro'], ['after', 'timeOfDay'], ['days', 'weekdays', 'pastSchedules']]) {
          if (group.some(k => Object.hasOwn(prior, k))) {
            for (const k of group) if (!Object.hasOwn(prior, k)) delete fields[k];
          }
        }
      }
      merged[id] = fields;
    }
  }
  return merged;
}

/** Pass the *original* destination rows so local app bindings, active sessions, etc.
 * survive. The result is a write set for this device only. Never export it as-is. */
export function mergeDevice(current: Device, incoming: Device): Device {
  const clean = sanitizeDevice(incoming);
  const writes: Device = programBackupChanges(current, clean);
  // Old files have just one global string. Import a different one alongside the local original.
  if (Object.hasOwn(current, mistakeMemoKey) && clean[mistakeMemoKey]) {
    const other: string = JSON.parse(clean[mistakeMemoKey]);
    let local: unknown;
    try { local = JSON.parse(current[mistakeMemoKey]); } catch { /* Preserve the unreadable row too. */ }
    if (other && other !== local) {
      clean[legacyMemoCopiesKey] = JSON.stringify(memoCopies(JSON.parse(clean[legacyMemoCopiesKey] ?? '[]'), [other]));
    }
  }
  // What the file says about a 다짐 follows it to the ID it gets here.
  const moved = movedInsights(current[INSIGHTS_KEY], clean[INSIGHTS_KEY]);
  if (moved.size) for (const [key, name] of [[resolutionLinesKey, 'resolutionId'], [activeResolutionKey, 'id']]) {
    if (clean[key]) clean[key] = JSON.stringify(JSON.parse(clean[key], (field, value) => field === name ? moved.get(value) ?? value : value));
  }
  for (const [key, raw] of Object.entries(clean)) {
    if (isStepKey(key)) {
      const prior = current[key] === undefined ? emptySteps : readSteps(key, JSON.parse(current[key]));
      const next = unionSteps(key, prior, readSteps(key, JSON.parse(raw)));
      if (next !== prior) writes[key] = JSON.stringify(next);
      continue;
    }
    if (key === meditationKey || isPlanningKey(key) || isPlanningExtraKey(key) || isReadingKey(key) || isEbookKey(key)) {
      if (!Object.hasOwn(current, key)) writes[key] = raw;
      continue;
    }
    if (isNoteKey(key)) {
      const book: NoteBook = current[key] ? new Map([[key, { revision: 0, pending: readNote(key, JSON.parse(current[key])) }]]) : new Map();
      const updated = importNotes(book, [[key, raw]]).book;
      if (updated !== book) writes[key] = exportNotes(updated)[key];
      continue;
    }
    if (isProgramBackupKey(key)) continue;
    if (isWorkoutKey(key)) {
      const book: WorkoutBook = current[key] ? importWorkout(new Map(), key, current[key]) : new Map();
      const updated = importWorkout(book, key, raw);
      if (updated !== book) writes[key] = exportWorkouts(updated)[key];
      continue;
    }
    if (isSkinKey(key)) {
      const book: SkinBook = current[key] ? importSkin(new Map(), key, current[key]) : new Map();
      const updated = importSkin(book, key, raw);
      if (updated !== book) writes[key] = exportSkin(updated)[key];
      continue;
    }
    if (isGrowthKey(key)) {
      const book: Book = current[key]
        ? new Map([[key, { revision: 0, pending: readPage(key, JSON.parse(current[key])) }]]) : new Map();
      const updated = importPage(book, key, readPage(key, JSON.parse(raw)));
      if (updated !== book) writes[key] = exportPages(updated)[key];
      continue;
    }
    if (!Object.hasOwn(current, key)) {
      writes[key] = key === resolutionLinesKey ? JSON.stringify(mergeRows(key, {}, JSON.parse(raw))) : raw;
      continue;
    }
    if (current[key] === raw || plain[key] || key === mistakeMemoKey || key === activeResolutionKey) continue;
    try {
      const prior: Json = JSON.parse(current[key]);
      const result = mergeRows(key, prior, JSON.parse(raw));
      if (!same(prior, result)) writes[key] = JSON.stringify(result);
    } catch { /* An unreadable local value is still owned by the user. Leave it untouched. */ }
  }
  return writes;
}

// Only step pages participate in the event union. All other settings keep their original IDs.
export function planStepImport(book: StepBook, incoming: Device, blocked?: ReadonlySet<string>, omitted: string[] = []) {
  const entries = Object.entries(incoming);
  const steps = entries.filter(([key]) => isStepKey(key));
  const device = Object.fromEntries(entries.filter(([key]) => !isStepKey(key)));
  const skipped = new Set([...omitted, ...steps.map(([key]) => key).filter(key => blocked?.has(key))]);
  const next = importSteps(book, steps, skipped);
  const changes = steps.filter(([key]) => next.get(key) !== book.get(key)).length;
  return { device, book: changes ? next : book, changes, partial: skipped.size > 0 };
}
