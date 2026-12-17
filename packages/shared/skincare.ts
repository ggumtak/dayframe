export const skinKey = "dayframe-skin-v1";
export const checksKey = (day: string) => "dayframe-skin-days-v1/" + day;
export const isSkinKey = (key: string) => key === skinKey || /^dayframe-skin-days-v1\/\d{4}-\d{2}-\d{2}$/.test(key);
export const maxTableColumns = 6;
export type Step = { id: string; text: string };
export type Block = { paragraph: string } | { bullets: string[] } | { steps: Step[] } | { table: string[][] };
export type Section = { id: string; title: string; subtitle?: string; blocks: Block[] };
export type Exercise = { title: string; subtitle?: string; before: Block[]; after: Block[] };
export type Routine = {
  title: string;
  subtitle?: string;
  intro?: Block[];
  routines: Section[];
  week: [string, string][];
  exercise?: Exercise;
  alternative?: Section;
  references?: Section[];
  closing?: string;
};
export type File = { version: 1; writeId?: string; document: Routine; previous?: Routine; copies: Routine[] };
export type Checks = { version: 1; exercise: boolean; checked: string[] };
export const emptyChecks: Checks = { version: 1, exercise: false, checked: [] };
export const stepsOf = (blocks: Block[]) => blocks.flatMap(b => "steps" in b ? b.steps : []);
export const mark = (half: number, step: Step) => half + ":" + step.id;

// Structural subset of Temporal.ZonedDateTime so either workspace can supply its clock.
type Clock = { hour: number; toPlainDate(): { subtract(d: { days: number }): { dayOfWeek: number; toString(): string } } };
export function skinDay(now: Clock, start: number) {
  const date = now.toPlainDate().subtract({ days: now.hour < start ? 1 : 0 });
  return { date: date.toString(), index: date.dayOfWeek - 1, half: now.hour < start || now.hour >= 18 ? 1 : 0 };
}

export function plan(doc: Routine, day: number, half: number, exercise: boolean) {
  const routine = doc.routines.find(s => s.id === doc.week[day][half])!;
  const extra = !half && exercise ? doc.exercise : undefined;
  const groups = extra ? [
    { label: "운동 전", blocks: extra.before },
    { label: "운동 후", blocks: extra.after },
    { label: "아침 루틴", blocks: routine.blocks },
  ] : [{ label: "", blocks: routine.blocks }];
  return { routine, extra, groups, steps: groups.flatMap(group => stepsOf(group.blocks)) };
}

export class InvalidRoutine extends Error {}
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InvalidRoutine(message);
}
function fields(input: unknown, path: string, allowed: string[]) {
  requireValue(input && typeof input === "object" && !Array.isArray(input), path + " must be an object");
  for (const k of Object.keys(input)) requireValue(allowed.includes(k), path + "." + k + " is not supported");
  return input as Record<string, unknown>;
}
function list(x: unknown, path: string, min = 1, max = 100): unknown[] {
  requireValue(Array.isArray(x) && x.length >= min && x.length <= max, path + " must have " + min + "–" + max + " items");
  return x;
}
function text(x: unknown, path: string, blank = false) {
  requireValue(typeof x === "string" && (blank || x.trim()) && !x.includes("\0") && !/[\uD800-\uDFFF]/u.test(x),
    path + " must be valid " + (blank ? "" : "non-empty ") + "text");
  return x;
}
const validKey = /^[A-Za-z0-9_-]{1,80}$/;
const heading = (v: Record<string, unknown>, path: string) => ({
  title: text(v.title, path + ".title"),
  ...(v.subtitle !== undefined ? { subtitle: text(v.subtitle, path + ".subtitle", true) } : {}),
});

// Stored values must already be canonical. Only input may omit IDs or use titles in the plan.
// Match repeated lines by occurrence within a section, even across block boundaries.
export function parseRoutine(input: unknown, generate?: () => string, old?: Routine): Routine {
  const doc = fields(input, "document", ["title", "subtitle", "intro", "routines", "week", "exercise", "alternative", "references", "closing"]);
  const ids = new Set<string>();
  function id(value: unknown, path: string, prior?: string) {
    const key = value === undefined && generate ? prior ?? generate() : value;
    requireValue(typeof key === "string" && validKey.test(key), path + ".id needs 1–80 letters (A–Z, a–z), digits, _ or -");
    requireValue(!ids.has(key), path + ".id must be unique");
    ids.add(key);
    return key;
  }

  function blocks(input: unknown, path: string, prior?: Block[]): Block[] {
    const previous = stepsOf(prior ?? []);
    return list(input, path).map((raw, i) => {
      const p = path + "[" + i + "]";
      const block = fields(raw, p, ["paragraph", "bullets", "steps", "table"]);
      requireValue(Object.keys(block).length === 1, p + " needs exactly one of paragraph, bullets, steps, table");
      if ("paragraph" in block) return { paragraph: text(block.paragraph, p + ".paragraph") };
      if ("bullets" in block) return { bullets: list(block.bullets, p + ".bullets").map((b, j) => text(b, p + ".bullets[" + j + "]")) };
      if ("steps" in block) return { steps: list(block.steps, p + ".steps").map((item, j) => {
        const at = p + ".steps[" + j + "]";
        const step = generate && typeof item === "string" ? { text: item, id: undefined } : fields(item, at, ["id", "text"]);
        const line = text(step.text, at + ".text");
        const match = previous.find(v => v.text === line && !ids.has(v.id));
        return { id: id(step.id, at, match?.id), text: line };
      }) };
      let width = 0;
      return { table: list(block.table, p + ".table", 2).map((row, j) => {
        const at = p + ".table[" + j + "]";
        const cells = list(row, at, width || 2, width || maxTableColumns);
        width = cells.length;
        return cells.map((c, k) => text(c, at + "[" + k + "]", true));
      }) };
    });
  }
  function section(input: unknown, path: string, prior?: Section[]): Section {
    const row = fields(input, path, ["id", "title", "subtitle", "blocks"]);
    const previous = prior?.find(s => row.id === undefined ? s.title === row.title : s.id === row.id);
    return { id: id(row.id, path, previous?.id), ...heading(row, path), blocks: blocks(row.blocks, path + ".blocks", previous?.blocks) };
  }
  const routines = list(doc.routines, "routines").map((v, i) => {
    const s = section(v, "routines[" + i + "]", old?.routines);
    requireValue(stepsOf(s.blocks).length, "routines[" + i + "] needs at least one step");
    return s;
  });
  const week = list(doc.week, "week (Mon–Sun)", 7, 7).map((row, i): [string, string] => {
    const pair = list(row, "week[" + i + "] (morning, evening)", 2, 2);
    function resolve(index: number) {
      const name = pair[index];
      const exact = routines.find(s => s.id === name);
      if (exact) return exact.id;
      const matches = routines.filter(s => s.title === name);
      requireValue(generate && matches.length === 1, "week[" + i + "][" + index + "] needs a routine ID or unique title");
      return matches[0].id;
    }
    return [resolve(0), resolve(1)];
  });
  let exercise: Exercise | undefined;
  if (doc.exercise !== undefined) {
    const v = fields(doc.exercise, "exercise", ["title", "subtitle", "before", "after"]);
    exercise = { ...heading(v, "exercise"), before: blocks(v.before, "exercise.before", old?.exercise?.before),
      after: blocks(v.after, "exercise.after", old?.exercise?.after) };
    requireValue(stepsOf(exercise.before).length && stepsOf(exercise.after).length, "exercise needs steps in before and after");
  }
  const result: Routine = {
    ...heading(doc, "document"),
    ...(doc.intro !== undefined ? { intro: blocks(doc.intro, "intro", old?.intro) } : {}),
    routines, week,
    ...(exercise ? { exercise } : {}),
    ...(doc.alternative !== undefined ? { alternative: section(doc.alternative, "alternative", old?.alternative && [old.alternative]) } : {}),
    ...(doc.references !== undefined ? { references: list(doc.references, "references", 0).map((v, i) =>
      section(v, "references[" + i + "]", old?.references)) } : {}),
    ...(doc.closing !== undefined ? { closing: text(doc.closing, "closing", true) } : {}),
  };
  requireValue(JSON.stringify(result).length <= 200_000, "document exceeds 200,000 characters with IDs");
  return result;
}

export function readFile(input: unknown): File {
  const row = fields(input, "record", ["version", "document", "previous", "copies", "writeId"]);
  requireValue(row.version === 1 && Array.isArray(row.copies), "Unsupported routine version or copies");
  return { version: 1, ...(row.writeId !== undefined && { writeId: text(row.writeId, "writeId") }), document: parseRoutine(row.document), copies: row.copies.map(v => parseRoutine(v)),
    ...(row.previous !== undefined ? { previous: parseRoutine(row.previous) } : {}) };
}

export function replace(file: File | undefined, document: Routine): File {
  return { version: 1, document, copies: file?.copies ?? [], ...(file && { previous: file.document }) };
}

export function readChecks(input: unknown): Checks {
  const row = fields(input, "checks", ["version", "exercise", "checked"]);
  requireValue(row.version === 1 && typeof row.exercise === "boolean" && Array.isArray(row.checked)
    && row.checked.every(k => typeof k === "string" && /^[01]:[A-Za-z0-9_-]{1,80}$/.test(k))
    && new Set(row.checked).size === row.checked.length, "Invalid check record");
  return { version: 1, exercise: row.exercise, checked: row.checked };
}
