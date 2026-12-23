import { equalData } from "../../../packages/shared/dayChanges.ts";
import { LIST_COLORS, LIST_ICONS, listColorEntry, type ListColorId } from "../../../packages/shared/listLook.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { addSavedFilter, DEFAULT_SAVED_FILTERS, isQuickFilterKey, parseSavedFilters, QUICK_FILTER_KEYS, type SavedFilter } from "../../../packages/shared/savedFilters.ts";
import { isHiddenTag } from "../../../packages/shared/taskKind.ts";
import { positionsFor } from "../../../packages/shared/taskOrdering.ts";
import { type ChecklistTemplate, newTemplate, parseTemplates } from "../../../packages/shared/templates.ts";
import type { Priority, Project, Section, Tag, Task, TaskTag } from "../../../packages/shared/types.ts";
import { changedNote, ConfirmFailure, confirmHint, confirmToken, deleteStep, requireExpected } from "./deleteConfirmation.ts";
import { deletableRuns } from "./habitDetails.ts";
import { asMap, editRecord, isObject, type Read } from "./records.ts";
import { reference, type TaskAccess } from "./taskDetails.ts";

// Lists, sections, tags, saved filters and checklist templates. Lists, sections and tags are rows. How a list looks,
// the filters and the templates are account records, as on the phone.
type Args = Record<string, unknown>;

const metaKey = "dayframe-project-meta-v1", filtersKey = "dayframe-saved-filters-v1", templatesKey = "dayframe-checklist-templates";
const colorIds = LIST_COLORS.map(color => color.id);
const flags = { check_only_default: "checkOnlyDefault", pinned: "pinned", checklist_mode: "checklistMode", show_progress: "showProgress" } as const;
const line = { type: "string" };

export const itemProperties = {
  color: { type: "string", enum: colorIds },
  check_only_default: { type: "boolean" }, pinned: { type: "boolean" }, checklist_mode: { type: "boolean" }, show_progress: { type: "boolean" },
  query: { type: "string", maxLength: 200, description: "Search words with #list, @tag, p1–p4, due:today|overdue|week|none, has:subtasks, has:notes, is:recurring, or - in front to leave out" },
  quick_filters: { type: "array", items: { type: "string", enum: [...QUICK_FILTER_KEYS] }, maxItems: QUICK_FILTER_KEYS.length },
  include_completed: { type: "boolean" },
  items: { type: "array", items: line, minItems: 1, maxItems: 100, description: "Checklist lines in order" },
  notes: line, priority: { type: "integer", minimum: 1, maximum: 4 }, duration_minutes: { type: "integer", minimum: 1, maximum: 1440 },
  tags: { type: "array", items: line, maxItems: 20 },
} as const;
export const itemHelp = "projects and sections also take id with position (top, bottom, {before: id} or {after: id}) instead of a name: pinned lists stay above the others, sections stay in their list. "
  + "project_meta: id and any of color, icon (" + LIST_ICONS.join(", ") + "), pinned, checklist_mode, show_progress, check_only_default (new tasks are 체크만). "
  + "filters (저장한 필터): a new one takes name and query and/or quick_filters; to change one supply id, expected (current name) and only what changes. pinned shows it in 목록. "
  + "templates (체크리스트 템플릿): name and items, optional notes, priority, duration_minutes and tags saves a new one; there is no editing. ";

function only(args: Args, ...allowed: string[]) {
  const extra = Object.keys(args).find(key => key !== "area" && !allowed.includes(key));
  if (extra) throw new RecordError(extra + " does not belong to this edit.");
}
function words(value: unknown, field: string, max: number) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new RecordError(field + " needs 1–" + max + " characters.");
  return value.trim();
}
function flag(value: unknown, field: string) {
  if (typeof value !== "boolean") throw new RecordError(field + " must be true or false.");
  return value;
}
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The stored list as it is, so an entry this server does not know stays in it. */
function rows(payload: unknown, fallback: readonly unknown[] = []): readonly unknown[] {
  if (payload === null) return fallback;
  if (!Array.isArray(payload)) throw new RecordError("Unreadable record. Do not overwrite.");
  return payload;
}
const withId = (id: string) => (row: unknown) => isObject(row) && typeof row.id === "string" && row.id.trim() === id;
/** Two rows under one ID cannot be told apart, and only one of them would be shown. */
function single(stored: readonly unknown[], id: string) {
  if (stored.filter(withId(id)).length > 1) throw new RecordError("Two entries share this ID. Change it in the app.");
}
const filtersOf = (stored: readonly unknown[]) => parseSavedFilters(JSON.stringify(stored));

const showFilter = ({ id, name, query, quickFilters, includeCompleted, pinned }: SavedFilter) =>
  ({ id, name, query, quick_filters: quickFilters, include_completed: includeCompleted, pinned });
const showTemplate = ({ id, title, items, notes, priority, defaultDurationMinutes, tags, builtin }: ChecklistTemplate) => ({
  id, name: title, items, ...(notes ? { notes } : {}), ...(priority ? { priority } : {}), ...(tags ? { tags } : {}),
  ...(defaultDurationMinutes ? { duration_minutes: defaultDurationMinutes } : {}), ...(builtin ? { builtin } : {}),
});

/** What is set for one list, under the names project_meta takes. */
export function listLook(meta: unknown) {
  const own = isObject(meta) ? meta : {};
  const color = typeof own.color === "string" ? listColorEntry(own.color)?.id : undefined;
  return {
    ...(color ? { color } : {}), ...(typeof own.icon === "string" ? { icon: own.icon } : {}),
    ...Object.fromEntries(Object.entries(flags).filter(([name, key]) => name === "check_only_default" || own[key] === true).map(([name, key]) => [name, own[key] === true])),
  };
}

export function readItems(api: TaskAccess, read: Read, view: "filters" | "templates") {
  return api.records(async db => view === "filters"
    ? { filters: filtersOf(rows((await read(db, filtersKey))?.payload ?? null, DEFAULT_SAVED_FILTERS)).map(showFilter) }
    : { templates: parseTemplates(rows((await read(db, templatesKey))?.payload ?? null)).map(showTemplate) });
}

export async function editListLook(api: TaskAccess, read: Read, id: string, args: Args) {
  only(args, "id", "color", "icon", ...Object.keys(flags));
  const patch: Args = {};
  if ("color" in args) {
    const color = LIST_COLORS.find(item => item.id === args.color as ListColorId);
    if (!color) throw new RecordError("color must be one of " + colorIds.join(", ") + ".");
    patch.color = color.stored;
  }
  if ("icon" in args) {
    if (!(LIST_ICONS as readonly unknown[]).includes(args.icon)) throw new RecordError("icon must be one of " + LIST_ICONS.join(", ") + ".");
    patch.icon = args.icon;
  }
  for (const [name, key] of Object.entries(flags)) if (name in args) patch[key] = flag(args[name], name);
  if (!Object.keys(patch).length) throw new RecordError("Supply id and at least one thing to change.");
  if (!(await api.all<Project>("projects")).some(project => project.id === id)) throw new RecordError("Unknown project");
  let saved: unknown;
  await api.records(db => editRecord(db, read, metaKey, payload => {
    const all = asMap(payload);
    saved = { color: LIST_COLORS[0].stored, icon: LIST_ICONS[0], ...asMap(all[id] ?? null), ...patch };
    return { ...all, [id]: saved };
  }));
  return { id, ...listLook(saved) };
}

/** Lists are ordered inside the pinned or the other group, sections inside their list, as on the phone. */
export async function moveItem(api: TaskAccess, read: Read, area: "projects" | "sections", id: string, position: unknown) {
  const all = await api.all<Project | Section>(area, Infinity);
  const item = all.find(row => row.id === id);
  if (!item) throw new RecordError("Unknown ID. Read list_projects.");
  let peers = all.filter(row => "project_id" in item ? (row as Section).project_id === item.project_id : true);
  if (area === "projects") {
    const meta = asMap((await api.records(db => read(db, metaKey)))?.payload ?? null);
    const pinned = (row: Project) => isObject(meta[row.id]) && (meta[row.id] as Args).pinned === true;
    peers = peers.filter(row => pinned(row) === pinned(item));
  }
  const before = [...peers].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "ko"));
  const others = before.filter(row => row.id !== id);
  let index = position === "top" ? 0 : others.length;
  if (position !== "top" && position !== "bottom") {
    const [side, anchor] = reference(position, ["before", "after"], "position must be top, bottom, {before: id} or {after: id}.");
    index = others.findIndex(row => row.id === anchor);
    if (index < 0) throw new RecordError(area === "projects" ? "The reference must be another list of the same group: pinned lists stand above the others."
      : "The reference must be another section of the same list.");
    if (side === "after") index++;
  }
  const ordered = [...others.slice(0, index), item, ...others.slice(index)];
  const order = ordered.map(row => row.name);
  if (ordered.every((row, at) => row === before[at])) return { id, changed: false, order };
  let changes = positionsFor(ordered, item);
  if (changes.length > 1) {
    // From the last one up, past every position in use: stopping half way leaves the others in their order, and a retry ends right.
    const top = Math.max(...peers.map(row => row.position));
    changes = ordered.map((row, at) => ({ id: row.id, position: top + (at + 1) * 1024 })).reverse();
  }
  for (const { id: row, position: value } of changes) await api.call("PATCH", area + "/" + row, { position: value });
  return { id, changed: true, order };
}

export async function editFilter(api: TaskAccess, read: Read, args: Args) {
  only(args, "id", "expected", "name", "query", "quick_filters", "include_completed", "pinned");
  const id = "id" in args ? words(args.id, "id", 100) : undefined;
  const patch: Partial<SavedFilter> = {};
  if ("name" in args) patch.name = words(args.name, "name", 60);
  if ("query" in args) {
    if (typeof args.query !== "string" || args.query.length > 200) throw new RecordError("query has up to 200 characters.");
    patch.query = args.query.trim();
  }
  if ("quick_filters" in args) {
    const keys = args.quick_filters;
    if (!Array.isArray(keys) || !keys.every(key => typeof key === "string" && isQuickFilterKey(key))) {
      throw new RecordError("quick_filters takes any of " + QUICK_FILTER_KEYS.join(", ") + ".");
    }
    patch.quickFilters = [...new Set(keys as string[])];
  }
  if ("include_completed" in args) patch.includeCompleted = flag(args.include_completed, "include_completed");
  if ("pinned" in args) patch.pinned = flag(args.pinned, "pinned");
  if (!Object.keys(patch).length) throw new RecordError("Supply what to change.");
  if (id ? typeof args.expected !== "string" : "expected" in args || !patch.name) {
    throw new RecordError(id ? "Supply the current name as expected." : "A new filter needs a name, and no expected.");
  }
  let saved: SavedFilter | undefined;
  await api.records(db => editRecord(db, read, filtersKey, payload => {
    const stored = rows(payload, DEFAULT_SAVED_FILTERS), filters = filtersOf(stored);
    if (id) single(stored, id);
    const before = id ? filters.find(filter => filter.id === id) : undefined;
    if (id && !before) throw new RecordError("Unknown filter. Read list_projects view filters.");
    // Also true for a repeat of an edit whose reply was lost: it changes nothing more.
    if (before && before.name !== args.expected && before.name !== patch.name) throw new RecordError("Filter changed. Read again before editing.");
    const input = { icon: "filter", query: "", quickFilters: [], includeCompleted: false, pinned: true, ...before, ...patch, name: patch.name ?? before!.name };
    if (!input.query && !input.quickFilters.length) throw new RecordError("A filter needs a query or quick_filters.");
    if (filters.some(filter => filter.id !== id && sameName(filter.name, input.name))) throw new RecordError("A filter with that name exists.");
    saved = addSavedFilter([], input)[0];
    return before ? stored.map(row => withId(before.id)(row) ? { ...row as Args, ...saved } : row) : [...stored, saved];
  }));
  return { filter: showFilter(saved!) };
}

export async function addTemplate(api: TaskAccess, read: Read, args: Args) {
  only(args, "name", "items", "notes", "priority", "duration_minutes", "tags");
  const title = words(args.name, "name", 500);
  const list = (value: unknown, field: string, max: number, length: number) => {
    if (!Array.isArray(value) || !value.length || value.length > max) throw new RecordError(field + " takes 1–" + max + " texts.");
    return value.map(item => words(item, field, length));
  };
  const items = list(args.items, "items", 100, 500);
  const notes = "notes" in args ? words(args.notes, "notes", 10_000) : undefined;
  const tags = "tags" in args ? list(args.tags, "tags", 20, 120) : undefined;
  if (tags?.some(isHiddenTag)) throw new RecordError("Reserved tag name");
  const whole = (field: "priority" | "duration_minutes", max: number) => {
    const value = args[field];
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > max) throw new RecordError(field + " must be 1–" + max + ".");
    return value as number;
  };
  const created = newTemplate({ title, icon: "check-square", items, notes, tags,
    priority: whole("priority", 4) as Priority | undefined, defaultDurationMinutes: whole("duration_minutes", 1440) });
  await api.records(db => editRecord(db, read, templatesKey, payload => {
    const stored = rows(payload);
    // A repeat after a lost reply ends here instead of saving a second copy.
    if (parseTemplates(stored).some(template => sameName(template.title, title))) throw new RecordError("A template with that name exists.");
    return [created, ...stored];
  }));
  return { added: showTemplate(created) };
}

export const deletableAreas = ["sections", "tags", "filters", "templates", "rotations", "break_ideas"] as const;

/** Everything here is deleted for good, so each needs the preview's token and the exact name. */
export async function deleteItem(api: TaskAccess, read: Read, args: Args) {
  const area = args.area;
  if (area === "projects") throw new ConfirmFailure("A whole list is deleted in the app: it would take every task in it.");
  if (!deletableAreas.some(name => name === area)) throw new ConfirmFailure("area must be one of " + deletableAreas.join(", ") + ".");
  if ("task_id" in args) throw new ConfirmFailure("Supply either task_id, or area with id.");
  const id = words(args.id, "id", 100), step = deleteStep(args);
  const runs = area === "rotations" || area === "break_ideas" ? deletableRuns[area] : undefined;
  const missing = () => new RecordError("Nothing with that ID. Read " + (runs ? "list_habits view run_setup" : "list_projects") + " again.");

  /** `state`: everything the token vouches for, when that is more than may be shown. */
  const settle = async (name: string, item: Args, warning: string, remove: () => Promise<unknown>, state: unknown = item) => {
    const token = await confirmToken([area, id, state]);
    const preview = { preview: true, deleted: false, permanent: true, area, item, confirm_token: token, warning, hint: confirmHint };
    if (step === "preview") return preview;
    requireExpected(args, name);
    if (args.confirm_token !== token) return { ...preview, refused: changedNote };
    await remove();
    return { deleted: name, area };
  };
  /** Conditional on the confirmed name, under the owner's RLS policy: a rename since the read deletes nothing. */
  const removeRow = (name: string) => api.records(async db => {
    let removed: Args[];
    try {
      removed = await db.rest<Args[]>(area as string, { id: "eq." + id, name: "eq." + name }, "DELETE", undefined, "return=representation");
    } catch (error) {
      // The reply may be lost after the delete.
      const left = await api.all<Section | Tag>(area as string, Infinity).catch(() => null);
      if (left && !left.some(row => row.id === id)) return;
      throw error;
    }
    if (!Array.isArray(removed) || removed.length !== 1) throw new ConfirmFailure("It changed. Nothing was deleted. Preview again.");
  });

  if (area === "sections") {
    const section = (await api.all<Section>("sections", Infinity)).find(row => row.id === id);
    if (!section) throw missing();
    const [projects, open] = await Promise.all([api.all<Project>("projects"), api.all<Task>("tasks?state=open", Infinity)]);
    return settle(section.name, { id, name: section.name, list: projects.find(project => project.id === section.project_id)?.name ?? null,
      open_tasks: open.filter(task => task.section_id === id).length },
    "The section is erased. Its tasks stay in the list, without a section.", () => removeRow(section.name));
  }
  if (area === "tags") {
    const tag = (await api.all<Tag>("tags", Infinity)).find(row => row.id === id && !isHiddenTag(row.name));
    if (!tag) throw missing();
    const [links, stored] = await Promise.all([api.all<TaskTag>("task-tags", Infinity), api.records(db => read(db, filtersKey))]);
    const term = "@" + tag.name.toLowerCase();
    const naming = filtersOf(rows(stored?.payload ?? null, DEFAULT_SAVED_FILTERS))
      .filter(filter => (filter.query.toLowerCase().replaceAll('"', "") + " ").includes(term + " ")).map(filter => filter.name);
    return settle(tag.name, { id, name: tag.name, tasks: links.filter(link => link.tag_id === id).length, filters_naming_it: naming },
      "The tag is erased and taken off every task, done ones too. The tasks stay. Filters that name it find nothing by it.", () => removeRow(tag.name));
  }
  const [key, fallback] = runs ? [runs.key, []] as const : area === "filters" ? [filtersKey, DEFAULT_SAVED_FILTERS] as const : [templatesKey, []] as const;
  const find = (payload: unknown) => {
    const stored = rows(payload, fallback);
    single(stored, id);
    const item: { id: string; name: string } | undefined = runs ? runs.list(stored, api.personal).find(row => row.id === id)
      : area === "filters" ? filtersOf(stored).map(showFilter).find(row => row.id === id)
      : parseTemplates(stored).map(showTemplate).find(row => row.id === id);
    // App links stay unnamed without 개인 기록, so the row itself is what must not change.
    return { stored, item, state: runs ? stored.find(withId(id)) : item };
  };
  const { item, state } = find((await api.records(db => read(db, key)))?.payload ?? null);
  if (!item) throw missing();
  return settle(item.name, item, runs?.warning ?? (area === "filters" ? "The filter is erased. The tasks it shows stay." : "The template is erased. Tasks made from it stay."),
    () => api.records(db => editRecord(db, read, key, payload => {
      const now = find(payload);
      if (now.item && !equalData(now.state, state)) throw new ConfirmFailure("It changed. Nothing was deleted. Preview again.");
      return now.item ? now.stored.filter(row => !withId(id)(row)) : payload;
    })), state);
}
