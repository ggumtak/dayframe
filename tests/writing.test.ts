import assert from "node:assert/strict";
import { test } from "node:test";
import { personalKey } from "../packages/shared/personalRecords.ts";
import { checksKey, skinKey } from "../packages/shared/skincare.ts";
import { parityBackend } from "./parityBackend.ts";

// Everything here is invented text. The parity backend keeps what was written.
const uuid = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const shift = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const weekday = new Date(today).getUTCDay();
const monday = shift(today, -((weekday + 6) % 7));
const past = "2026-03-02";
const thoughtKey = personalKey("thought", past);
const at = "2026-03-02T01:00:00.000Z";
type Backend = Awaited<ReturnType<typeof parityBackend>>;
const put = (b: Backend, key: string, payload: unknown, revision = 1) => b.records.set(key, { revision, payload });
const got = (b: Backend, key: string) => b.records.get(key)!.payload;
const diary = (content: unknown, more: object = {}) => ({ date: past, content, promptUsed: null, createdAt: at, updatedAt: at, ...more });
const edit = (b: Backend, area: string, args: object) => b.ok("edit_item", { area, ...args });
const refuse = (b: Backend, area: string, args: object) => b.refused("edit_item", { area, ...args });
/** Preview, then the confirmed delete. */
async function erase(b: Backend, args: object, meanwhile?: () => void) {
  const preview = await b.ok("delete_task", args);
  assert.equal(preview.deleted, false);
  meanwhile?.();
  return { preview, result: await b.call("delete_task", { ...args, expected: preview.expected, confirm_token: preview.confirm_token, confirm_delete: true }) };
}
const race = (b: Backend, run: () => void) => {
  let done = false;
  b.hooks.before = call => {
    if (done || !call.path.endsWith("exchange_records")) return;
    done = true;
    run();
  };
};
const loseOnce = (b: Backend) => {
  let done = false;
  b.hooks.lose = call => call.path.endsWith("exchange_records") && !done && (done = true);
};

test("without the personal permission nothing is read, written or previewed", async () => {
  const b = await parityBackend({ personal: false });
  put(b, thoughtKey, diary("봄비가 왔다"));
  assert.match(await refuse(b, "thought", { date: past, content: "더" }), /disabled/);
  for (const area of ["insights", "mistakes", "bucket", "practices", "practice_day", "practice_week", "skin_checks"]) assert.match(await refuse(b, area, {}), /disabled/);
  assert.doesNotMatch(await b.refused("delete_task", { area: "thought", date: past }), /봄비/);
  assert.equal(b.writes().length, 0);
  assert.equal(b.calls.some(call => call.path.endsWith("account_records")), false);
});

test("diary: adding keeps what is there, unknown fields and other versions, on the newest day", async () => {
  const b = await parityBackend();
  put(b, thoughtKey, diary("아침 산책", { otherTexts: ["다른 폰에서 쓴 글"], mood: 3 }));
  race(b, () => put(b, thoughtKey, diary("아침 산책\n\n저녁에 쓴 글", { otherTexts: ["다른 폰에서 쓴 글"], mood: 3 }), 2));
  assert.equal((await edit(b, "thought", { date: past, content: "AI로 덧붙인 글" })).changed, true);
  const day = got(b, thoughtKey);
  assert.equal(day.content, "아침 산책\n\n저녁에 쓴 글\n\nAI로 덧붙인 글");
  assert.deepEqual([day.otherTexts, day.mood, day.createdAt], [["다른 폰에서 쓴 글"], 3, at]);
});

test("diary: a repeat after a lost reply adds nothing twice", async () => {
  const b = await parityBackend();
  loseOnce(b);
  const args = { area: "thought", date: past, content: "한 번만 남을 글\n\n둘째 문단" };
  assert.equal((await b.ok("edit_item", args)).changed, true);
  // The client never heard back either and sends it again.
  assert.equal((await b.ok("edit_item", args)).changed, false);
  assert.equal(got(b, thoughtKey).content, args.content);
  assert.deepEqual(Object.keys(got(b, thoughtKey)).sort(), ["content", "createdAt", "date", "promptUsed", "updatedAt"]);
});

test("diary: replacing needs the revision read and keeps the earlier text once", async () => {
  const b = await parityBackend();
  put(b, thoughtKey, diary("처음 글"), 4);
  const args = { date: past, action: "replace", content: "새 글" };
  assert.match(await refuse(b, "thought", args), /revision/);
  assert.match(await refuse(b, "thought", { ...args, revision: 3 }), /another device/);
  assert.equal(got(b, thoughtKey).content, "처음 글");
  loseOnce(b);
  assert.deepEqual(await edit(b, "thought", { ...args, revision: 4 }), { area: "thought", date: past, revision: 5, changed: true, earlier_text: "kept under 다른 기록" });
  assert.deepEqual(await edit(b, "thought", { ...args, revision: 4 }), { area: "thought", date: past, revision: 5, changed: false });
  assert.deepEqual([got(b, thoughtKey).content, got(b, thoughtKey).otherTexts], ["새 글", ["처음 글"]]);
  // Written on the phone between the read and the save.
  race(b, () => put(b, thoughtKey, diary("폰에서 고친 글"), 6));
  await refuse(b, "thought", { ...args, content: "또 새 글", revision: 5 });
  assert.equal(got(b, thoughtKey).content, "폰에서 고친 글");
});

test("diary: text is kept whole or refused with the limit, and days that cannot be read stay as they are", async () => {
  const b = await parityBackend();
  const long = "가".repeat(49_990);
  put(b, thoughtKey, diary(long));
  assert.match(await refuse(b, "thought", { date: past, content: "열 글자가 넘는 글입니다" }), /50000/);
  assert.match(await refuse(b, "thought", { date: past, content: "나".repeat(50_001) }), /50000 characters and this has 50001/);
  assert.match(await refuse(b, "thought", { date: shift(today, 3), content: "내일 일" }), /not come yet/);
  for (const content of ["", "  ", null, 3, "a\u0000b", "\ud800"]) await refuse(b, "thought", { date: past, content });
  assert.equal(got(b, thoughtKey).content, long);
  for (const broken of [diary(undefined), diary(7), ["글"], "글", diary("글", { otherTexts: "하나" })]) {
    put(b, thoughtKey, broken);
    await refuse(b, "thought", { date: past, content: "더" });
    await refuse(b, "thought", { date: past, content: "더", action: "replace", revision: 1 });
    await b.refused("delete_task", { area: "thought", date: past });
    assert.deepEqual(b.records.get(thoughtKey), { revision: 1, payload: broken });
  }
  assert.equal(b.writes().length, 0);
});

test("diary: a delete says what goes, needs the date and token, and stops when the day changed", async () => {
  const b = await parityBackend();
  put(b, thoughtKey, diary("지울 글\n둘째 줄", { otherTexts: ["남은 글", "또 남은 글"] }));
  const preview = await b.ok("delete_task", { area: "thought", date: past });
  assert.match(preview.warning, /2 other versions/);
  assert.equal(preview.item.first_line, "지울 글");
  const confirmed = { area: "thought", date: past, confirm_token: preview.confirm_token, confirm_delete: true };
  assert.match(await b.refused("delete_task", { ...confirmed, expected: "2026-03-03" }), /expected/);
  assert.match(await b.refused("delete_task", { ...confirmed, expected: past, id: "x" }), /date only/);
  const changed = await erase(b, { area: "thought", date: past }, () => put(b, thoughtKey, diary("폰에서 더 쓴 글"), 2));
  assert.match(changed.result.value.refused, /Changed/);
  assert.equal(got(b, thoughtKey).content, "폰에서 더 쓴 글");
  const again = await b.ok("delete_task", { area: "thought", date: past });
  race(b, () => put(b, thoughtKey, diary("지우는 순간에 쓴 글"), 3));
  assert.match(await b.refused("delete_task", { area: "thought", date: past, expected: past, confirm_token: again.confirm_token, confirm_delete: true }), /Nothing was deleted/);
  assert.equal(got(b, thoughtKey).content, "지우는 순간에 쓴 글");
  assert.equal((await erase(b, { area: "thought", date: past })).result.value.deleted, true);
  assert.equal(got(b, thoughtKey), null);
  // A day that was deleted can be written again.
  await edit(b, "thought", { date: past, content: "다시 쓴 글" });
  assert.equal(got(b, thoughtKey).content, "다시 쓴 글");
});

const insights = personalKey("insights"), choice = "dayframe-active-resolution-v1";
const insight = (id: string, kind: string, text: string, more: object = {}) => ({ id, kind, text, createdAt: at, ...more });

test("insights: add once, change only what was named, and keep every other row", async () => {
  const b = await parityBackend();
  put(b, insights, [insight("a", "insight", "물을 자주 마시자", { future: 1 })], 7);
  loseOnce(b);
  const args = { area: "insights", content: "먼저 시작하기", insight_kind: "resolve" };
  assert.equal((await b.ok("edit_item", args)).changed, true);
  const added = await b.ok("edit_item", args);
  assert.equal(added.changed, false);
  assert.equal(got(b, insights).length, 2);
  await edit(b, "insights", { id: "a", revision: 8, pinned: true });
  assert.deepEqual(got(b, insights)[0], insight("a", "insight", "물을 자주 마시자", { future: 1, pinned: true }));
  await edit(b, "insights", { id: "a", revision: 9, pinned: false });
  assert.equal("pinned" in got(b, insights)[0], false);
  await refuse(b, "insights", { id: "a", revision: 9, content: "늦은 수정" });
  await refuse(b, "insights", { id: "zz", revision: 10, content: "없는 글" });
  await refuse(b, "insights", { content: "종류 없음" });
  assert.match(await refuse(b, "insights", { content: "가".repeat(2001), insight_kind: "insight" }), /2000/);
  assert.equal(b.records.get(insights)!.revision, 10);
});

test("insights: one broken row stops every edit of the list", async () => {
  const b = await parityBackend();
  for (const broken of [[insight("a", "insight", "글"), { id: "b" }], { a: 1 }, [insight("a", "insight", "하나"), insight("a", "resolve", "둘")]]) {
    put(b, insights, broken);
    await refuse(b, "insights", { content: "새 글", insight_kind: "insight" });
    await refuse(b, "insights", { id: "a", revision: 1, pinned: true });
    await b.refused("delete_task", { area: "insights", id: "a" });
  }
  assert.equal(b.writes().length, 0);
});

test("today's resolution is chosen and cleared by ID without touching the list", async () => {
  const b = await parityBackend();
  put(b, insights, [insight("a", "insight", "깨달음"), insight("r", "resolve", "일찍 자기"), insight("s", "resolve", "천천히 먹기")]);
  put(b, choice, { id: "s", at: "2099-01-01T00:00:00.000Z" });
  await edit(b, "insights", { id: "r", active: true });
  assert.deepEqual(got(b, choice), { id: "r", at: "2099-01-01T00:00:00.001Z" });
  await edit(b, "insights", { id: "s", active: false });
  assert.equal(got(b, choice).id, "r");
  await refuse(b, "insights", { id: "a", active: true });
  await refuse(b, "insights", { id: "r", active: "yes" });
  const { preview, result } = await erase(b, { area: "insights", id: "r" });
  assert.match(preview.warning, /하루의 다짐/);
  assert.equal(result.value.deleted, true);
  assert.deepEqual(got(b, insights).map((row: { id: string }) => row.id), ["a", "s"]);
  put(b, choice, { id: 5 }, 9);
  await refuse(b, "insights", { id: "s", active: true });
  assert.deepEqual(got(b, choice), { id: 5 });
});

const mistakes = personalKey("mistakes");
const mistake = (id: string, date: string, rawText: string, more: object = {}) => ({ id, date, weekSaturday: "2026-03-07", rawText, createdAt: at, updatedAt: at, ...more });

test("mistakes: an entry, its plan, its task and the week's commitment", async () => {
  const b = await parityBackend({ tables: { tasks: [{ id: uuid(1), title: "점검하기", completed_at: null }] } });
  const added = await edit(b, "mistakes", { content: "우산을 두고 왔다", date: past });
  assert.equal((await edit(b, "mistakes", { content: "우산을 두고 왔다", date: past })).id, added.id);
  assert.equal(got(b, mistakes).entries.length, 1);
  assert.equal(got(b, mistakes).entries[0].weekSaturday, "2026-03-07");
  await edit(b, "mistakes", { id: added.id, revision: 1, fix_plan: "현관에 걸어 두기", reviewed: true, task_id: uuid(1) });
  let [entry] = got(b, mistakes).entries;
  assert.deepEqual([entry.fixPlan, entry.reviewed, entry.taskId], ["현관에 걸어 두기", true, uuid(1)]);
  assert.equal((await edit(b, "mistakes", { id: added.id, revision: 1, fix_plan: "현관에 걸어 두기" })).changed, false);
  await refuse(b, "mistakes", { id: added.id, revision: 2, task_id: uuid(9) });
  await edit(b, "mistakes", { id: added.id, revision: 2, clear: ["task", "fix_plan"] });
  [entry] = got(b, mistakes).entries;
  assert.equal(entry.taskId, undefined);
  assert.ok(!entry.fixPlan);
  await edit(b, "mistakes", { date: past, revision: 3, weekly_commitment: "나가기 전에 한 번 보기" });
  assert.equal(got(b, mistakes).reviews["2026-03-07"].weeklyCommitment, "나가기 전에 한 번 보기");
  assert.equal(got(b, mistakes).entries.length, 1);
  await refuse(b, "mistakes", { id: added.id, revision: 4, clear: ["task"], task_id: uuid(1) });
});

test("mistakes: unknown fields stay, a delete names the week's summary, broken stores are refused", async () => {
  const b = await parityBackend();
  put(b, mistakes, { version: 9, entries: [mistake("m", past, "늦잠", { taskId: uuid(1), later: 1 })],
    reviews: { "2026-03-07": { weekSaturday: "2026-03-07", weeklyInsight: "일찍 자자", weeklyCommitment: "11시 취침", organizedAt: at, other: 2 } } });
  await edit(b, "mistakes", { id: "m", revision: 1, reviewed: true });
  assert.deepEqual([got(b, mistakes).version, got(b, mistakes).entries[0].later], [9, 1]);
  const { preview, result } = await erase(b, { area: "mistakes", id: "m" });
  assert.match(preview.warning, /summary goes too/);
  assert.equal(preview.expected, "늦잠");
  assert.equal(result.value.deleted, true);
  const after = got(b, mistakes);
  assert.deepEqual([after.version, after.entries, after.reviews["2026-03-07"].weeklyCommitment, after.reviews["2026-03-07"].other], [9, [], "11시 취침", 2]);
  // Two under one ID: an edit or a delete would reach both.
  put(b, mistakes, { entries: [mistake("d", past, "하나"), mistake("d", past, "둘")], reviews: {} }, 9);
  assert.match(await refuse(b, "mistakes", { id: "d", revision: 9, reviewed: true }), /cannot be read/);
  assert.ok((await b.call("delete_task", { area: "mistakes", id: "d", preview_only: true })).isError);
  assert.equal(got(b, mistakes).entries.length, 2);
  for (const broken of [[], { entries: {} }, { entries: [], reviews: [] }, { entries: [], reviews: { "2026-03-07": 1 } }]) {
    put(b, mistakes, broken, 20);
    const before = b.writes().length;
    await refuse(b, "mistakes", { content: "새 실수" });
    assert.equal(b.writes().length, before, JSON.stringify(broken));
  }
});

const bucket = personalKey("bucket");

test("bucket: add on top, rename, tick, move and delete with its other titles", async () => {
  const b = await parityBackend();
  put(b, bucket, { wishes: [{ id: "w1", title: "바다 보기", done: false, alternatives: ["동해 보기"], extra: 1 }, { id: "w2", title: "기타 배우기", done: false }], deletedIds: ["old"] });
  const added = await edit(b, "bucket", { name: "별 사진 찍기" });
  assert.equal(added.changed, true);
  assert.equal((await edit(b, "bucket", { name: "별 사진 찍기" })).id, added.id);
  await edit(b, "bucket", { id: "w1", revision: 2, name: "겨울 바다 보기", done: true });
  assert.deepEqual(got(b, bucket).wishes[1], { id: "w1", title: "겨울 바다 보기", done: true, alternatives: ["동해 보기"], extra: 1 });
  await edit(b, "bucket", { id: "w2", position: { before: added.id } });
  assert.deepEqual(got(b, bucket).wishes.map((wish: { id: string }) => wish.id), ["w2", added.id, "w1"]);
  await refuse(b, "bucket", { id: "w2", position: { before: "w2" } });
  await refuse(b, "bucket", { id: "w2", revision: 1, done: true });
  assert.match(await refuse(b, "bucket", { name: "가".repeat(301) }), /300/);
  const { preview, result } = await erase(b, { area: "bucket", id: "w1" });
  assert.match(preview.warning, /1 other version /);
  assert.equal(result.value.deleted, true);
  assert.deepEqual([got(b, bucket).wishes.length, got(b, bucket).deletedIds], [2, ["old", "w1"]]);
  put(b, bucket, { wishes: [{ id: "w1" }], deletedIds: [] }, 30);
  await refuse(b, "bucket", { name: "새 소원" });
  assert.equal(b.records.get(bucket)!.revision, 30);
});

const practices = personalKey("practices");
const practice = (id: string, name: string, more: object = {}) => ({ id, kind: "practice", name, createdAt: 1, updatedAt: 1, ...more });
const page = (items: object[], more: object = {}) => ({ version: 1, items, deletedIds: [], ...more });
const habit = { id: uuid(5), name: "스트레칭", archived_at: null, position: 0 };

test("practices: add, pin one at a time, pause, resume and archive", async () => {
  const b = await parityBackend({ tables: { habits: [habit] } });
  put(b, bucket, { wishes: [{ id: "w1", title: "기타 배우기", done: false }], deletedIds: [] });
  const a = await edit(b, "practices", { name: "기타", goal: "한 곡 끝까지", bucket_id: "w1", unit: "곡", target_date: "2027-05-01", pinned: true, habit_id: uuid(5) });
  // Sent again with everything it holds, its own habit is not taken for another practice's.
  assert.deepEqual(await edit(b, "practices", { name: "기타", habit_id: uuid(5) }), { area: "practices", id: a.id, changed: false, note: "Already saved with these words. Nothing was added again." });
  const c = await edit(b, "practices", { name: "그림" });
  assert.equal((await edit(b, "practices", { name: "그림" })).id, c.id);
  assert.match(await refuse(b, "practices", { id: c.id, revision: 2, habit_id: uuid(5) }), /already linked/);
  await edit(b, "practices", { id: c.id, revision: 2, pinned: true });
  const rows = () => got(b, practices).items;
  assert.deepEqual(rows().map((row: { pinned?: boolean }) => !!row.pinned), [false, true]);
  await edit(b, "practices", { id: c.id, revision: 3, state: "paused" });
  assert.deepEqual([rows()[1].state, !!rows()[1].pinned], ["paused", false]);
  await refuse(b, "practices", { id: c.id, revision: 4, pinned: true });
  await edit(b, "practices", { id: c.id, revision: 4, state: "active" });
  assert.equal("state" in rows()[1], false);
  assert.equal(rows()[1].resumedAt, rows()[1].updatedAt);
  await edit(b, "practices", { id: a.id, revision: 5, clear: ["goal", "link", "bucket_id"], name: "통기타" });
  assert.deepEqual([rows()[0].name, "goal" in rows()[0], "link" in rows()[0], "wishId" in rows()[0], rows()[0].unit], ["통기타", false, false, false, "곡"]);
  for (const wrong of [{ target_date: "2026-02-30" }, { goal: null }, { clear: ["name"] }, { bucket_id: "nope" }, { state: "done" }, {}]) {
    await refuse(b, "practices", { id: a.id, revision: 6, ...wrong });
  }
  await b.refused("delete_task", { area: "practices", id: a.id });
  assert.equal(b.records.get(practices)!.revision, 6);
});

test("practice sessions: add, change, protect timers and conflict copies, delete", async () => {
  const b = await parityBackend();
  put(b, practices, page([practice("p", "기타", { unit: "곡" }), practice("q", "쉬는 연습", { state: "paused" })]));
  const key = personalKey("practice_day", past);
  const entry = (id: string, more: object) => ({ id, kind: "entry", day: past, practiceId: "p", createdAt: 1, updatedAt: 1, ...more });
  put(b, key, page([entry("f:x", { did: "집중", seconds: 600, focusId: "x" }), entry("f:y", { pending: true, focusId: "y" })], { copies: [entry("f:x", { did: "다른 폰 글", seconds: 600, focusId: "x" })] }));
  const add = { date: past, practice_id: "p", did: "코드 연습", minutes: 20, value: "3" };
  const added = await edit(b, "practice_day", add);
  assert.equal((await edit(b, "practice_day", add)).changed, false);
  const row = (id: string) => got(b, key).items.find((item: { id: string }) => item.id === id);
  assert.deepEqual([row(added.id).seconds, row(added.id).unit], [1200, "곡"]);
  await refuse(b, "practice_day", { ...add, practice_id: "q" });
  await refuse(b, "practice_day", { date: past, practice_id: "p" });
  await refuse(b, "practice_day", { ...add, did: "다른 것", value: "많이" });
  await refuse(b, "practice_day", { date: past, id: "f:x", revision: 2, minutes: 5 });
  await refuse(b, "practice_day", { date: past, id: "f:y", revision: 2, did: "몰래" });
  await edit(b, "practice_day", { date: past, id: "f:x", revision: 2, next: "빠르게" });
  assert.deepEqual([row("f:x").seconds, row("f:x").next, got(b, key).copies.length], [600, "빠르게", 1]);
  await refuse(b, "practice_day", { date: past, id: added.id, revision: 3, clear: ["did", "minutes", "value"] });
  const { preview, result } = await erase(b, { area: "practice_day", date: past, id: "f:x" });
  assert.match(preview.warning, /1 other version /);
  assert.equal(result.value.deleted, true);
  assert.deepEqual([got(b, key).items.length, got(b, key).deletedIds, got(b, key).copies], [2, ["f:x"], []]);
  await b.refused("delete_task", { area: "practice_day", date: past, id: "f:y" });
  put(b, key, page([{ id: "z" }]), 40);
  await refuse(b, "practice_day", add);
  assert.equal(b.records.get(key)!.revision, 40);
});

test("practice weeks: one pledge for this or the next week, whatever day the week was keyed from", async () => {
  const b = await parityBackend();
  put(b, practices, page([practice("p", "기타")]));
  const key = personalKey("practice_week", monday), add = { date: today, practice_id: "p", content: "매일 십 분" };
  const pledge = await edit(b, "practice_week", add);
  assert.equal(pledge.date, monday);
  assert.equal((await edit(b, "practice_week", add)).id, pledge.id);
  await refuse(b, "practice_week", { ...add, content: "다른 약속" });
  b.tables.tasks = [{ id: uuid(6), name: "악보 찾기" }];
  assert.match(await refuse(b, "practice_week", { ...add, task_id: uuid(6) }), /already has its pledge/);
  await refuse(b, "practice_week", { ...add, date: shift(monday, 14) });
  await refuse(b, "practice_week", { ...add, date: past });
  await edit(b, "practice_week", { date: monday, id: pledge.id, revision: 1, result: "some", content: "이틀에 한 번" });
  assert.deepEqual([got(b, key).items[0].result, got(b, key).items[0].text], ["some", "이틀에 한 번"]);
  await edit(b, "practice_week", { date: monday, id: pledge.id, revision: 2, clear: ["result"] });
  assert.equal("result" in got(b, key).items[0], false);
  assert.equal((await erase(b, { area: "practice_week", date: monday, id: pledge.id })).result.value.deleted, true);
  // A week kept from Sunday covers part of this one.
  const other = shift(monday, -1);
  put(b, personalKey("practice_week", other), page([{ id: uuid(7), kind: "week", week: other, practiceId: "p", text: "예전 약속", createdAt: 1, updatedAt: 1 }]));
  assert.match(await refuse(b, "practice_week", add), new RegExp(other));
  assert.equal(got(b, key).items.length, 0);
});

test("skin checks: only today's steps, by absolute value", async () => {
  const b = await parityBackend();
  const half = (id: string) => ({ title: "루틴", blocks: [{ steps: [{ id, text: "세안하기" }] }] });
  put(b, skinKey, skin(half));
  const key = checksKey(today), check = { date: today, step_id: "am", half: "morning", checked: true };
  put(b, key, { version: 1, exercise: false, checked: ["1:pm"] });
  assert.deepEqual(await edit(b, "skin_checks", check), { area: "skin_checks", date: today, half: "morning", step: "세안하기", checked: true });
  await edit(b, "skin_checks", check);
  assert.deepEqual(got(b, key), { version: 1, exercise: false, checked: ["1:pm", "0:am"] });
  assert.equal(b.writes().length, 1);
  await edit(b, "skin_checks", { ...check, checked: false });
  assert.deepEqual(got(b, key).checked, ["1:pm"]);
  await edit(b, "skin_checks", { date: today, exercise: true });
  assert.equal(got(b, key).exercise, true);
  for (const wrong of [{ date: shift(today, -1) }, { step_id: "pm" }, { half: "noon" }, { checked: null }]) await refuse(b, "skin_checks", { ...check, ...wrong });
  put(b, key, { version: 2 }, 9);
  await refuse(b, "skin_checks", check);
  assert.equal(b.records.get(key)!.revision, 9);
});

/** A routine whose every day has the step "am" in the morning and "pm" in the evening. */
function skin(section: (id: string) => object) {
  return { version: 1, copies: [], document: { title: "피부", routines: [{ id: "m", ...section("am") }, { id: "e", ...section("pm") }],
    week: Array.from({ length: 7 }, () => ["m", "e"]) } };
}

test("diary: a whole day fits however the client writes its letters", async () => {
  const b = await parityBackend(), content = "가".repeat(50_000);
  b.hooks.encode = json => json.replace(/[^\x20-\x7e]/g, letter => "\\u" + letter.charCodeAt(0).toString(16).padStart(4, "0"));
  assert.equal((await edit(b, "thought", { date: past, content })).changed, true);
  assert.equal(got(b, thoughtKey).content, content);
});

test("a repeat is only a fresh entry with the same words, so a real second one is saved", async () => {
  const b = await parityBackend();
  put(b, practices, { version: 1, items: [{ id: uuid(1), kind: "practice", name: "기타", createdAt: 1, updatedAt: 1 }], deletedIds: [] });
  const add = (content: string) => edit(b, "thought", { date: past, content });
  for (const text of ["약 먹음", "점심 먹음", "약 먹음"]) assert.equal((await add(text)).changed, true);
  const repeat = await add("약 먹음");
  assert.equal(repeat.changed, false);
  assert.match(repeat.note, /10 minutes/);
  assert.equal(got(b, thoughtKey).content, "약 먹음\n\n점심 먹음\n\n약 먹음");
  const hourAgo = Date.now() - 3_600_000, old = new Date(hourAgo).toISOString();
  put(b, thoughtKey, { ...got(b, thoughtKey), updatedAt: old }, 20);
  assert.equal((await add("약 먹음")).changed, true);

  const session = () => edit(b, "practice_day", { date: past, practice_id: uuid(1), minutes: 20 });
  assert.equal((await session()).changed, true);
  assert.equal((await session()).changed, false);
  const key = personalKey("practice_day", past), page = got(b, key);
  put(b, key, { ...page, items: page.items.map((item: object) => ({ ...item, createdAt: hourAgo, updatedAt: hourAgo })) }, 20);
  assert.equal((await session()).changed, true);
  assert.equal(got(b, key).items.length, 2);

  const slip = () => edit(b, "mistakes", { date: past, content: "늦잠" });
  assert.equal((await slip()).changed, true);
  assert.equal((await slip()).changed, false);
  put(b, mistakes, { ...got(b, mistakes), entries: got(b, mistakes).entries.map((item: object) => ({ ...item, createdAt: old })) }, 20);
  assert.equal((await slip()).changed, true);
});

test("an existing entry never swallows what else a request asked for", async () => {
  const b = await parityBackend();
  const ask = { name: "기타", goal: "한 곡 끝까지", unit: "곡", target_date: "2027-05-01", pinned: true };
  assert.equal((await edit(b, "practices", ask)).changed, true);
  assert.equal((await edit(b, "practices", ask)).changed, false);
  assert.equal((await edit(b, "practices", { name: "기타" })).changed, false);
  for (const more of [{ goal: "두 곡" }, { unit: "번" }, { target_date: "2027-06-01" }, { pinned: false }]) {
    assert.match(await refuse(b, "practices", { name: "기타", ...more }), /differs.*Change it by id/);
  }
  await edit(b, "insights", { content: "먼저 시작하기", insight_kind: "resolve" });
  assert.match(await refuse(b, "insights", { content: "먼저 시작하기", insight_kind: "resolve", pinned: true }), /differs/);
  const { id } = await edit(b, "bucket", { name: "바다 보기" });
  await edit(b, "bucket", { id, revision: 1, done: true });
  assert.match(await refuse(b, "bucket", { name: "바다 보기" }), /differs/);
});

test("mistakes: a delete preview tells split parts apart, and a week keeps its hidden or unknown fields", async () => {
  const b = await parityBackend(), whole = "늦잠을 자고 우산도 두고 옴";
  put(b, mistakes, { entries: [mistake("a", past, whole, { aiRawPart: "늦잠을 자고", aiSummary: "늦잠" }), mistake("b", past, whole, { aiRawPart: "우산도 두고 옴", aiSummary: "우산" })],
    reviews: { "2026-03-07": { weekSaturday: "2026-03-07", weeklyInsight: "일찍 자자", organizedAt: at, other: 2 } } });
  const preview = await b.ok("delete_task", { area: "mistakes", id: "b", preview_only: true });
  assert.deepEqual([preview.item.part, preview.item.summary], ["우산도 두고 옴", "우산"]);
  await edit(b, "mistakes", { date: "2026-03-05", revision: 1, weekly_commitment: "11시 취침" });
  assert.deepEqual([got(b, mistakes).reviews["2026-03-07"].other, got(b, mistakes).reviews["2026-03-07"].weeklyInsight], [2, "일찍 자자"]);
  const odd = { entries: [], reviews: { "2026-03-05": { weekSaturday: "2026-03-05", weeklyInsight: "일찍 자자" } } };
  put(b, mistakes, odd, 9);
  await refuse(b, "mistakes", { date: "2026-03-05", revision: 9, weekly_commitment: "11시 취침" });
  assert.deepEqual(got(b, mistakes), odd);
});
