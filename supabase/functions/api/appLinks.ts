import { appName, type LinkedApp, linksInRecords } from "../../../packages/shared/appLinks.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import type { Supabase } from "./http.ts";
import type { Read } from "./records.ts";

// Which app opens with a habit, a Pomodoro subject or a task. Only the phone knows what is installed, so an assistant can
// link nothing but an app the owner already linked somewhere. What someone uses is private: it needs 개인 기록.
export const metaKey = "dayframe-habit-meta-v1", rotationsKey = "dayframe-pomodoro-rotations-v1", taskAppsKey = "dayframe-task-apps-v1";
const allowedKey = "dayframe-routine-apps-v1";

export const appProperty = {
  type: "string", description: "App that opens with it: a name or package from linked_apps in list_habits view run_setup, or none. Needs personal permission",
} as const;

export function requireApps(personal: boolean) {
  if (!personal) throw new RecordError("App links are private. The owner can enable 개인 기록 in 설정 → 외부 AI 연동 for this connection.");
}

export async function linkedApps(db: Supabase, read: Read): Promise<LinkedApp[]> {
  const [habits, rotations, tasks, allowed] = await Promise.all([metaKey, rotationsKey, taskAppsKey, allowedKey].map(async key => (await read(db, key))?.payload));
  return linksInRecords({ habits, rotations, tasks, allowed });
}

/** Each app once, under a name when any link has one. */
export function showApps(links: readonly LinkedApp[]) {
  const names = new Map<string, string>();
  for (const link of links) if ((names.get(link.app) ?? link.app) === link.app) names.set(link.app, appName(link));
  return [...names].map(([app, name]) => ({ name, package: app }));
}

const plain = (text: string) => text.replace(/\s+/g, "").toLowerCase();

/** The one linked app with this package or name. `undefined` for none, which takes a link away. */
export function chooseApp(links: readonly LinkedApp[], wanted: unknown): LinkedApp | undefined {
  if (typeof wanted !== "string" || !wanted.trim()) throw new RecordError("app must be a name or package, or none.");
  const word = wanted.trim();
  if (word.toLowerCase() === "none") return undefined;
  const exact = links.filter(link => link.app === word);
  const apps = showApps(exact.length ? exact : links.filter(link => plain(appName(link)) === plain(word)));
  if (apps.length === 1) return { app: apps[0].package, ...(apps[0].name === apps[0].package ? {} : { appLabel: apps[0].name }) };
  if (apps.length) throw new RecordError("Several linked apps have this name. Use the package: " + apps.map(app => app.package).join(", ") + ".");
  const known = showApps(links).map(app => app.name).slice(0, 40);
  throw new RecordError("Nothing was changed: that app is not linked to anything yet. "
    + (known.length ? "Linked so far: " + known.join(", ") + ". " : "") + "The owner links a new one on the phone first, in a habit or a task.");
}
