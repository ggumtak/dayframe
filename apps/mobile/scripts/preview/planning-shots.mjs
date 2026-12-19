// Synthetic account and Android responses only. Exercise the real account pages and native navigation hints.
import { Temporal } from '@js-temporal/polyfill';

import * as copy from '../../src/features/planning/copy.ts';
import * as extra from '../../src/features/planning/copyExtra.ts';
import { createFixtures, ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const date = Temporal.Now.plainDateISO(TIME_ZONE).toString();
const prefix = 'local/planning-v1/' + encodeURIComponent(USER_ID) + '/';
const viewport = { width: 360, height: 760 };
const storage = {
  'dayframe-account': USER_ID,
  'account-sync/mirror-owner': USER_ID,
  'dayframe-day-type-v1': JSON.stringify({ kinds: { [date]: 'work' }, auto: [] }),
  'dayframe-daily-focus-v1': JSON.stringify({ date, mitIds: [ids.detailTask], eveningIds: [] }),
  [prefix + 'dayframe-planning-v1']: JSON.stringify({ version: 1, revision: 1, base: {
    version: 1, enabled: true, openOnBoot: true, quietUntilDone: true, cutoffMinutes: 720,
  } }),
};
const habitId = index => '00000000-0000-4000-8005-' + String(index).padStart(12, '0');
const fixtureHabits = createFixtures().habits;
const morningName = fixtureHabits.find(habit => habit.id === habitId(2)).name;
const eveningName = fixtureHabits.find(habit => habit.id === habitId(4)).name;
const bound = { ...storage, ['local/planning-extras-v1/' + encodeURIComponent(USER_ID) + '/dayframe-planning-bindings-v1']: JSON.stringify({
  version: 1, revision: 1, base: { version: 1, morningHabitId: habitId(2), eveningHabitId: habitId(4) },
}) };
const device = (granted = true) => rpc + releases + `(() => {
  const allowed = ${granted};
  let released = false;
  const response = () => JSON.stringify({ status: !allowed ? 'NO_ACCESS' : released ? 'RELEASED' : 'ACTIVE', pending: {},
    quietSupported: true, policyAccess: allowed, exactAlarms: true, overlay: allowed, bootEnrolled: true, quietEnrolled: true });
  window.ExpoDomWebView = { expoModulesProxy: { DayframePlanning: {
    capability: () => 2, sync: async () => response(), acknowledge: async () => {}, detach: async () => {},
    finish: async (owner, date, outcome) => { released = true; window.planningResult = outcome; return response(); }
  } } };
})();`;
// B: the evening draft and the morning confirmation.
const tomorrow = Temporal.PlainDate.from(date).add({ days: 1 }).toString();
const draftKey = day => 'local/planning-drafts-v1/' + encodeURIComponent(USER_ID) + '/dayframe-planning-drafts-v1/' + day;
const fixtureTasks = createFixtures().tasks;
const taskNamed = title => fixtureTasks.find(task => task.title === title);
const standup = taskNamed('팀 스탠드업');
const review = taskNamed('디자인 리뷰 피드백 정리');
const milk = taskNamed('우유랑 계란 사기');
const draftFor = (picks, extra = {}) => ({
  version: 1, date, dayKind: null, mitIds: picks.map(task => task.id),
  occurrences: picks.map(task => ({ id: task.id, due: task.due_at })),
  updatedAt: new Date(Date.now() - 10 * 3_600_000).toISOString(), writeId: '00000000-0000-4000-8009-000000000001', ...extra,
});
const withDraft = (base, draft) => ({ ...base, 'dayframe-daily-focus-v1': JSON.stringify({ date: '', mitIds: [], eveningIds: [] }),
  [draftKey(date)]: JSON.stringify({ version: 1, revision: 1, base: draft }) });
// The mock database of the current shot, for checking what the app actually wrote.
let db;
const keep = mock => { db = mock; };
const evening = '/morning-plan?mode=evening';
const savedDraft = async page => page.evaluate(key => {
  const row = JSON.parse(localStorage.getItem(key) ?? 'null');
  return row?.pending ?? row?.base ?? null;
}, draftKey(tomorrow));
const untouched = { measure: async page => {
  // Saving an evening draft never writes today's priorities or the calendar.
  const [focus, kinds] = await page.evaluate(() => [localStorage.getItem('dayframe-daily-focus-v1'), localStorage.getItem('dayframe-day-type-v1')]);
  if (focus !== storage['dayframe-daily-focus-v1'] || kinds !== storage['dayframe-day-type-v1']) throw Error('Evening save changed today');
} };
const eveningLogged = { measure: async () => {
  const log = db.habitLogs.find(item => item.habit_id === habitId(4) && item.log_date === date);
  if (log?.status !== 'completed' || log.count !== 1) throw Error('Evening habit not logged once: ' + JSON.stringify(log));
} };
const mineKept = { measure: async page => {
  const focus = JSON.parse(await page.evaluate(() => localStorage.getItem('dayframe-daily-focus-v1')));
  if (focus.date !== date || focus.mitIds.join() !== ids.detailTask) throw Error('Today\'s priorities replaced: ' + JSON.stringify(focus));
} };
const expect = expectText => ({ expectText });
const tap = label => ({ click: { label } });
const outcome = status => ({ measure: async page => {
  const saved = await page.evaluate(key => {
    const day = JSON.parse(localStorage.getItem(key));
    return [window.planningResult, (day?.pending ?? day?.base)?.status ?? null];
  }, prefix + 'dayframe-planning-days-v1/' + date);
  if (saved[0] !== status || saved[1] !== (status === 'release' ? null : status)) throw Error('Unexpected outcome ' + saved);
} });
export default [
  { name: 'planning-entry', path: '/', steps: [expect(copy.planningTitle)] },
  { name: 'planning-review', path: '/?planningBoot=42', steps: [
    expect(copy.planningDone), expect(copy.planningRelease), expect(copy.planningSkip), expect(copy.planningPastCount(1, 1)),
  ] },
  { name: 'planning-settings', path: '/?planningSettings=1', steps: [
    expect(copy.planningSettingsTitle), expect(copy.planningCutoff), expect(copy.planningActive),
  ] },
  { name: 'planning-complete', path: '/', steps: [tap(copy.planningTitle), tap(copy.planningDone), expect(copy.planningComplete), outcome('done')] },
  { name: 'planning-skipped', path: '/?planningBoot=43', steps: [tap(copy.planningSkip), expect(copy.planningSkipped), outcome('skipped')] },
  { name: 'planning-release', path: '/', steps: [tap(copy.planningTitle), tap(copy.planningRelease), expect(copy.planningTitle), outcome('release')] },
  { name: 'planning-access', path: '/settings/planning', initScript: device(false),
    steps: [expect(copy.planningAllowPolicy), expect(copy.planningAllowOverlay)] },
  { name: 'planning-cutoff', path: '/settings/planning', steps: [
    // Whole-text match: the quiet hint above also contains the row's title.
    { click: { text: new RegExp('^' + copy.planningCutoff + '$') } }, { fill: { label: copy.planningCutoff, value: '12:01' } },
    expect(copy.planningInvalidTime), { fill: { label: copy.planningCutoff, value: '10:30' } }, tap(copy.planningSave),
    { measure: async page => {
      const row = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), prefix + 'dayframe-planning-v1');
      if ((row.pending ?? row.base).cutoffMinutes !== 630) throw Error('Cutoff not persisted');
    } },
  ] },
  { name: 'planning-triage', path: '/morning-plan', steps: [
    tap(createFixtures().tasks.find(task => task.id === ids.detailTask).title),
    expect('0 / 3'), { click: { text: copy.planningTriage } }, expect('오늘 정리'),
  ] },
  // Two existing synthetic daily habits bound as planning habits (open today in the fixtures).
  { name: 'planning-habit-today', path: '/', storage: bound, steps: [
    expect(morningName), expect(eveningName), tap(copy.planningCheck(morningName)), expect(copy.planningRoleDone),
    { measure: async page => {
      if (await page.evaluate(() => window.planningResult) !== 'done') throw Error('Morning habit did not settle planning');
    } },
  ] },
  { name: 'planning-habit-evening', path: '/', storage: bound, steps: [
    tap(copy.planningCheck(eveningName)),
    { measure: async page => {
      if (await page.evaluate(() => window.planningResult) !== undefined) throw Error('Evening habit touched the device');
    } },
  ] },
  { name: 'planning-habit-settings', path: '/settings/planning', storage: bound, steps: [
    expect(copy.planningHabitsTitle), expect(copy.planningMorningHabit), expect(morningName), expect(eveningName),
  ] },
  // B: evening planning drafts tomorrow; nothing but explicit moves changes real data until the morning.
  { name: 'evening-entry', path: '/', storage: bound, steps: [tap(copy.planningOpen(eveningName)), expect(copy.eveningTitle)] },
  { name: 'evening-empty', path: evening, storage: bound, prepare: mock => { keep(mock); mock.tasks = []; }, steps: [
    expect(copy.eveningTitle), expect(copy.eveningLeftoversNone), expect(copy.eveningNoSchedule), expect(copy.eveningNoChoices),
    tap(copy.eveningSave), expect(copy.eveningSaved), untouched, eveningLogged,
    { measure: async page => {
      const draft = await savedDraft(page);
      if (!draft || draft.date !== tomorrow || draft.mitIds.length || draft.dayKind !== null) throw Error('Empty draft ' + JSON.stringify(draft));
    } },
  ] },
  { name: 'evening-populated', path: evening, storage: bound, prepare: keep, steps: [
    expect(copy.eveningLeftovers), expect(taskNamed('블로그 글 초안 쓰기').title),
    expect(copy.eveningRepeats), expect('0 / 3'),
  ] },
  { name: 'evening-three', path: evening, storage: bound, prepare: keep, steps: [
    // A leftover moved to tomorrow is a real move, at once; then three priorities, and a fourth is refused.
    { click: { text: /^\d+개 더 보기$/ } }, tap(copy.eveningMoveLabel(milk.title)), { wait: 400 },
    tap('블로그 글 초안 쓰기'), tap('비타민 챙겨 먹기'), tap(milk.title), expect('3 / 3'),
    { measure: async () => {
      const moved = db.tasks.find(task => task.id === milk.id);
      if (Temporal.Instant.from(moved.due_at).toZonedDateTimeISO(TIME_ZONE).toPlainDate().toString() !== tomorrow) throw Error('Not moved');
    } },
    { scroll: 600 }, tap(copy.eveningSave), expect(copy.eveningSaved), untouched, eveningLogged,
    { measure: async page => {
      const draft = await savedDraft(page);
      if (draft?.mitIds.length !== 3 || !draft.mitIds.includes(milk.id)) throw Error('Draft ' + JSON.stringify(draft));
    } },
  ] },
  { name: 'evening-kind', path: evening, storage: bound, prepare: keep, steps: [
    tap('쉬는 날'), { scroll: 900 }, tap(copy.eveningSave), expect(copy.eveningSaved), untouched,
    { measure: async page => {
      if ((await savedDraft(page))?.dayKind !== 'rest') throw Error('Day kind not proposed');
    } },
  ] },
  { name: 'morning-compact', path: '/morning-plan', storage: withDraft(storage, draftFor([standup, review], { dayKind: 'rest' })), steps: [
    expect(copy.confirmGuide), expect(copy.confirmAccept), expect(copy.confirmEdit), expect(standup.title),
    // The calendar says 출근하는 날 for today: shown before it is replaced.
    expect(copy.confirmKindConflict('출근하는 날')),
    tap(copy.confirmAccept), expect(copy.planningComplete), outcome('done'),
    { measure: async page => {
      const [focus, kinds] = await page.evaluate(() => [JSON.parse(localStorage.getItem('dayframe-daily-focus-v1')),
        JSON.parse(localStorage.getItem('dayframe-day-type-v1'))]);
      if (focus.date !== date || focus.mitIds.join() !== [standup.id, review.id].join()) throw Error('Focus ' + JSON.stringify(focus));
      // 'rest' on a weekend is the usual kind, stored as no override; either way not the replaced 'work'.
      if (kinds.kinds[date] === 'work') throw Error('Kind ' + JSON.stringify(kinds));
    } },
  ] },
  { name: 'morning-overnight', path: '/morning-plan', prepare: mock => { mock.tasks = mock.tasks.filter(task => task.id !== review.id); },
    storage: withDraft(storage, draftFor([standup, review, milk], { dayKind: 'c_deleted00' })), steps: [
      // A priority deleted overnight is dropped with a note; a deleted day kind blocks until a new choice.
      expect(copy.confirmMissingTask), expect(copy.confirmDropped.gone), expect('2 / 3'), expect(copy.eveningKindMissing),
    ] },
  { name: 'morning-conflict', path: '/morning-plan', storage: {
    ...withDraft(storage, draftFor([standup])),
    // Another device already chose today's priorities.
    'dayframe-daily-focus-v1': JSON.stringify({ date, mitIds: [ids.detailTask], eveningIds: [] }),
  }, steps: [
    // Two different lists: nothing starts until she picks; keeping hers leaves it untouched.
    expect(extra.confirmFocusChoose), expect(extra.confirmFocusKeepToday), expect(extra.confirmFocusUseDraft),
    { snap: 'choose' }, tap(extra.confirmFocusKeepToday), tap(copy.confirmAccept), expect(copy.planningComplete), mineKept,
  ] },
  { name: 'morning-kept', path: '/morning-plan', storage: {
    ...withDraft(storage, draftFor([])),
    'dayframe-daily-focus-v1': JSON.stringify({ date, mitIds: [ids.detailTask], eveningIds: [] }),
  }, steps: [
    // An empty draft never clears what she chose this morning.
    expect(extra.confirmFocusKept), tap(copy.confirmAccept), expect(copy.planningComplete), mineKept,
  ] },
  { name: 'morning-expanded', path: '/morning-plan', storage: withDraft(storage, draftFor([standup, review])), steps: [
    tap(copy.confirmEdit), expect(copy.planningDone), expect('2 / 3'),
    { measure: async page => {
      const focus = JSON.parse(await page.evaluate(() => localStorage.getItem('dayframe-daily-focus-v1')));
      if (focus.mitIds.join() !== [standup.id, review.id].join() || await page.evaluate(() => window.planningResult)) {
        throw Error('Edit must apply without finishing');
      }
    } },
  ] },
].map(shot => ({ viewport, initScript: device(), ...shot, storage: shot.storage ?? storage }));
