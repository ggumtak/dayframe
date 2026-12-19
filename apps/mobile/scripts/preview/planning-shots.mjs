// Synthetic account and Android responses only. Exercise the real account pages and native navigation hints.
import { Temporal } from '@js-temporal/polyfill';

import * as copy from '../../src/features/planning/copy.ts';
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
].map(shot => ({ viewport, initScript: device(), ...shot, storage: shot.storage ?? storage }));
