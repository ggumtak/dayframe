export const maxStepPageLength = 4_000_000;
export const catalogKey = 'dayframe-habit-steps-v1';
const dayPrefix = 'dayframe-habit-step-checks-v1/';
export const checksKey = (date: string) => dayPrefix + date;
export const isStepKey = (key: string) => key === catalogKey || key.startsWith(dayPrefix);
export const stepId = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export const stepDate = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value;
// PostgreSQL JSONB rejects NUL and isolated UTF-16 surrogates, including in saved parent names.
const storedText = (value: unknown): value is string => typeof value === 'string'
  && !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value);
export const stepTitle = (value: unknown): value is string => storedText(value)
  && value.length > 0 && value.length <= 120 && value === value.trim() && !/[\u0000-\u001f\u2028\u2029]/.test(value);

export type StepAction =
  | { kind: 'add'; step: string; title: string; name: string }
  | { kind: 'rename'; step: string; title: string }
  | { kind: 'move'; step: string; after: string | null }
  | { kind: 'delete'; step: string }
  | { kind: 'restore'; deletion: string }
  | { kind: 'link'; to: string }
  | { kind: 'set'; step: string; checked: boolean };
type Event = StepAction & { counter: number; habit: string; date: string };
export type StepPage = { v: 1; ops: Record<string, Event> };
export type Step = { id: string; title: string; checked: boolean };
export const emptySteps: StepPage = { v: 1, ops: {} };

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid habit step data');
}
function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
const sameEvent = (a: Event, b: Event) => Object.keys(a).length === Object.keys(b).length
  && Object.entries(a).every(([k, value]) => b[k as keyof Event] === value);

type Index = {
  max: number;
  root: (id: string) => string;
  groups: Map<string, [string, Event][]>;
  links: Map<string, Set<string>>;
  members: Map<string, Set<string>>;
  adds: Map<string, string>;
};
const indices = new WeakMap<StepPage, Index>();
export function stepIndex(page: StepPage): Index {
  const cached = indices.get(page);
  if (cached) return cached;
  const parent = new Map<string, string>(), links = new Map<string, Set<string>>();
  const adds = new Map<string, string>(), groups = new Map<string, [string, Event][]>();
  function root(id: string) {
    let r = id;
    while (parent.has(r)) r = parent.get(r)!;
    if (id !== r) parent.set(id, r);
    return r;
  }
  let max = 0;
  const entries = Object.entries(page.ops).sort(([a, x], [b, y]) => x.counter - y.counter || (a < b ? -1 : 1));
  for (const [, e] of entries) {
    max = Math.max(max, e.counter);
    if (e.kind === 'link') {
      const a = root(e.habit), b = root(e.to);
      if (a !== b) parent.set(b, a);
      if (!links.has(e.habit)) links.set(e.habit, new Set());
      links.get(e.habit)!.add(e.to);
    }
    if (e.kind === 'add') {
      requireValid(!adds.has(e.step));
      adds.set(e.step, e.habit);
    }
  }
  for (const [id, e] of entries) {
    const group = root(e.habit);
    const belongs = (step: string) => adds.has(step) && root(adds.get(step)!) === group;
    if ('step' in e && e.kind !== 'set') requireValid(belongs(e.step));
    if (e.kind === 'move' && e.after && adds.has(e.after)) requireValid(belongs(e.after));
    if (e.kind === 'restore') {
      const d = page.ops[e.deletion];
      requireValid(d?.kind === 'delete' && root(d.habit) === group);
    }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push([id, e]);
  }
  const members = new Map<string, Set<string>>();
  for (const [from, successors] of links) {
    const group = root(from);
    if (!members.has(group)) members.set(group, new Set());
    const ids = members.get(group)!;
    ids.add(from);
    for (const to of successors) ids.add(to);
  }
  const result = { root, groups, links, members, adds, max };
  indices.set(page, result);
  return result;
}

// Treat validated pages as immutable. Never decode a newer shape as an empty list.
export function readSteps(key: string, raw: unknown): StepPage {
  requireValid(key === catalogKey || (key.startsWith(dayPrefix) && stepDate(key.slice(dayPrefix.length))));
  requireValid(object(raw) && raw.v === 1 && object(raw.ops) && Object.keys(raw).length === 2
    && JSON.stringify(raw).length <= maxStepPageLength);
  for (const [id, e] of Object.entries(raw.ops)) {
    requireValid(stepId(id) && object(e) && stepId(e.habit) && stepDate(e.date)
      && typeof e.counter === 'number' && Number.isSafeInteger(e.counter) && e.counter > 0);
    const n = Object.keys(e).length;
    if (key !== catalogKey) {
      requireValid(key === checksKey(e.date) && e.kind === 'set' && stepId(e.step) && typeof e.checked === 'boolean' && n === 6);
    } else if (e.kind === 'link') requireValid(stepId(e.to) && e.habit !== e.to && n === 5);
    else if (e.kind === 'restore') requireValid(stepId(e.deletion) && n === 5);
    else {
      requireValid(stepId(e.step));
      switch (e.kind) {
        case 'add': requireValid(n === 7 && stepTitle(e.title) && storedText(e.name) && !!e.name.trim()); break;
        case 'rename': requireValid(n === 6 && stepTitle(e.title)); break;
        case 'delete': requireValid(n === 5); break;
        case 'move': requireValid(n === 6 && (e.after === null || stepId(e.after)) && e.after !== e.step); break;
        default: throw new Error('Unknown step event');
      }
    }
  }
  const page = raw as StepPage;
  stepIndex(page);
  return page;
}

export function unionSteps(key: string, first: StepPage, ...others: (StepPage | undefined)[]): StepPage {
  let ops = first.ops;
  for (const page of others) {
    if (!page || page === first) continue;
    for (const [id, event] of Object.entries(page.ops)) {
      if (ops[id]) requireValid(sameEvent(ops[id], event));
      else {
        if (ops === first.ops) ops = { ...ops };
        ops[id] = event;
      }
    }
  }
  return ops === first.ops ? first : readSteps(key, { v: 1, ops });
}

export function projectSteps(catalog: StepPage, day: StepPage, habit: string, date: string): Step[] {
  const index = stepIndex(catalog), group = index.root(habit);
  const rows = index.groups.get(group);
  if (!rows) return [];
  const order: string[] = [], titles = new Map<string, string>();
  const deleted = new Map<string, string>(), checked = new Map<string, boolean>();
  for (const [id, e] of rows) {
    if (e.date > date) continue;
    switch (e.kind) {
      case 'add': order.push(e.step); titles.set(e.step, e.title); break;
      case 'rename': titles.set(e.step, e.title); break;
      case 'delete': deleted.set(id, e.step); break;
      case 'restore': deleted.delete(e.deletion); break;
      case 'move': {
        const from = order.indexOf(e.step);
        if (from < 0) break;
        order.splice(from, 1);
        const at = e.after === null ? 0 : order.indexOf(e.after) + 1 || order.length;
        order.splice(at, 0, e.step);
      }
    }
  }
  for (const step of deleted.values()) titles.delete(step);
  const checks = stepIndex(day);
  const members = index.members.get(group);
  const sets = members ? [...members].flatMap(id => checks.groups.get(id) ?? []) : checks.groups.get(habit) ?? [];
  if (members) sets.sort(([a, x], [b, y]) => x.counter - y.counter || (a < b ? -1 : 1));
  for (const [, e] of sets) if (e.kind === 'set' && e.date === date) checked.set(e.step, e.checked);
  return order.filter(id => titles.has(id)).map(id => ({ id, title: titles.get(id)!, checked: checked.get(id) ?? false }));
}

export function appendStep(catalog: StepPage, day: StepPage, habit: string, date: string, action: StepAction, id: string) {
  const check = action.kind === 'set';
  const key = check ? checksKey(date) : catalogKey;
  const page = check ? day : catalog;
  const existing = page.ops[id];
  const event = { ...action, habit, date, counter: existing?.counter ?? stepIndex(page).max + 1 };
  if (existing) {
    requireValid(sameEvent(existing, event));
    return { key, page, last: false };
  }
  const visible = projectSteps(catalog, day, habit, date);
  const has = (step: string) => visible.some(s => s.id === step);
  if (action.kind === 'add') requireValid(!stepIndex(catalog).adds.has(action.step));
  else if ('step' in action) requireValid(has(action.step));
  if (action.kind === 'move' && action.after !== null) requireValid(has(action.after));
  const last = check && action.checked && visible.some(s => s.id === action.step && !s.checked)
    && visible.every(s => s.checked || s.id === action.step);
  return { key, page: readSteps(key, { v: 1, ops: { ...page.ops, [id]: event } }), last };
}

export function shouldCheckIn(last: boolean, habit: { cadence: string; target_count: number; archived_at: string | null }, log: unknown) {
  return last && !habit.archived_at && (habit.cadence === 'weekly' || habit.target_count === 1) && !log;
}
