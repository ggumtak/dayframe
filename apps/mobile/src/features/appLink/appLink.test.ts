import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { parseCommandReply } from '../ai/schemas.ts';
import { snapshotTask } from '../clipboard/itemClipboardModel.ts';
import { habitApp, habitApps, OPEN_WITHIN_MS, parseTaskApps, pendingOpen } from './model.ts';
import { createOpener } from './opener.ts';

function phone(installed: string[], allowedInRun?: string[]) {
  const saved = Object.freeze({ apps: Object.freeze(['book', 'video', 'game']), scopes: Object.freeze(['focus']) });
  const log: string[] = [];
  const state = { blocked: [] as string[], run: allowedInRun, front: true, back: undefined as (() => void) | undefined };
  const opener = createOpener({
    choices: () => saved,
    configure: (apps) => { state.blocked = apps; },
    allowInRun: (app) => { if (allowedInRun) state.run = app ? [...allowedInRun, app] : allowedInRun; },
    launch: (app) => {
      if (!installed.includes(app)) throw new Error('missing');
      // What the guard would do the moment the app comes to the front.
      log.push(app + (state.blocked.includes(app) || (state.run && !state.run.includes(app)) ? ' closed' : ' open'));
    },
    inFront: () => state.front,
    onReturn: (back) => {
      state.back = back;
      return () => { state.back = undefined; };
    },
  });
  return { opener, state, log, saved };
}

test('the guard lets the linked app through before it opens, during its focus and after the button, and never changes the saved list', () => {
  const { opener, state, log, saved } = phone(['book', 'video']);
  opener.setFocused([]);
  assert.deepEqual(state.blocked, ['book', 'video', 'game']);

  // The button: allowed until Dayframe is in front again.
  assert.equal(opener.open('book'), 'opened');
  assert.deepEqual([state.blocked, log], [['video', 'game'], ['book open']]);
  state.back!();
  assert.deepEqual([state.blocked, state.back], [['book', 'video', 'game'], undefined]);

  // Its own focus: allowed until that ends, whether or not Dayframe was opened in between.
  opener.setFocused(['book']);
  opener.open('book');
  state.back!();
  assert.deepEqual(state.blocked, ['video', 'game']);
  // Another task's app opened during it, then the focus ends while that app is in front.
  opener.open('video');
  assert.deepEqual(state.blocked, ['game']);
  opener.setFocused([]);
  assert.deepEqual(state.blocked, ['book', 'game']);
  opener.release();
  assert.deepEqual([state.blocked, saved.apps, log.some(line => line.endsWith('closed'))], [['book', 'video', 'game'], ['book', 'video', 'game'], false]);
});

test('an app that is not installed reports it and leaves nothing allowed; nothing opens from the background', () => {
  const { opener, state, log } = phone([]);
  opener.setFocused([]);
  assert.equal(opener.open('book'), 'missing');
  assert.deepEqual([state.blocked, state.back], [['book', 'video', 'game'], undefined]);
  state.front = false;
  assert.equal(opener.open('book'), 'background');
  assert.deepEqual(log, []);
});

test('a routine run in progress lets the opened app stay and then follows 허용 앱 again', () => {
  const { opener, state, log } = phone(['book'], ['music']);
  opener.open('book');
  assert.deepEqual([log, state.run], [['book open'], ['music', 'book']]);
  state.back!();
  assert.deepEqual(state.run, ['music']);
});

test('the app opens once the started session is the running one, and not for another, an older or a late one', () => {
  const at = Date.parse('2026-12-23T01:00:00.000Z');
  const pending = { taskId: 't', at };
  const session = (task_id: string | null, offset: number) => ({ task_id, started_at: new Date(at + offset).toISOString() });
  assert.equal(pendingOpen(pending, null, at + 10), 'wait');
  assert.equal(pendingOpen(pending, session('other', -60_000), at + 10), 'wait');
  assert.equal(pendingOpen(pending, session('t', -60_000), at + 10), 'wait');
  assert.equal(pendingOpen(pending, session('t', 2), at + 40), 'open');
  // Published only when the owner came back much later: the timer runs, the app stays closed.
  assert.equal(pendingOpen(pending, session('t', 2), at + OPEN_WITHIN_MS + 1), 'drop');
});

test('links are read entry by entry, and a habit offers its own app or its only subject app', () => {
  assert.deepEqual(parseTaskApps(JSON.stringify({ a: { app: 'x', appLabel: 'X', extra: 1 }, b: { appLabel: 'no package' }, c: null, d: { app: 'y', appLabel: 3 } })),
    { a: { app: 'x', appLabel: 'X' }, d: { app: 'y' } });
  assert.deepEqual(parseTaskApps('[]'), {});
  const subjects = [{ app: 'x', appLabel: 'X' }, {}, { app: 'x' }];
  assert.deepEqual(habitApp({ pomodoro: { subjects } }), { app: 'x', appLabel: 'X' });
  assert.equal(habitApp({ pomodoro: { subjects: [...subjects, { app: 'y' }] } }), undefined);
  assert.deepEqual(habitApps({ app: 'z', pomodoro: { subjects } }).map(link => link.app), ['z', 'x']);
  assert.equal(habitApp({ app: 'z', pomodoro: { subjects } })?.app, 'z');
  assert.equal(habitApp(undefined), undefined);
});

test('task links survive an edit made before the stored record is read, follow copies, and go with a delete or the account', async (t) => {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@/features/sync/storage') {
      const mock = `export const disk = new Map([['dayframe-task-apps-v1', '{"old":{"app":"x","appLabel":"X"}}'],
          ['dayframe-task-pomodoro-v1', '{"old":{"focus":50,"rest":10,"rounds":2},"broken":{"focus":0,"rest":5,"rounds":2}}']]);
        export const recordStorage = { getItem: async k => disk.get(k) ?? null, setItem: async (k, v) => { disk.set(k, v); }, removeItem: async k => { disk.delete(k); } };
        export const onRecordChange = () => {};`;
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    }
    if (specifier === '@/lib/localStore') return next(new URL('../../lib/localStore.ts', import.meta.url).href, context);
    if (specifier === '@/features/sync/records') return next(new URL('../sync/records.ts', import.meta.url).href, context);
    if (specifier === '@/features/tasks/taskPomo') return next(new URL('../tasks/taskPomo.ts', import.meta.url).href, context);
    if (specifier === './model') return next('./model.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { copyTaskApps, forgetTaskApps, setTaskApp, taskApps } = await import('./taskApps.ts');
  const { resetAccountLocalStores } = await import('@/lib/localStore');
  const { setTaskPomo, taskPomos } = await import('@/features/tasks/taskPomo');
  const { disk } = await import('@/features/sync/storage') as unknown as { disk: Map<string, string> };
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const saved = () => JSON.parse(disk.get('dayframe-task-apps-v1') ?? 'null');

  setTaskApp('new', { app: 'y', appLabel: 'Y' });
  setTaskPomo('new', { focus: 25, rest: 5, rounds: 3 });
  copyTaskApps([['old', 'copy'], ['none', 'nothing']]);
  await settle();
  const long = { focus: 50, rest: 10, rounds: 2 }, short = { focus: 25, rest: 5, rounds: 3 };
  assert.deepEqual(taskPomos.get(), { old: long, new: short, copy: long });
  const x = { app: 'x', appLabel: 'X' }, y = { app: 'y', appLabel: 'Y' };
  assert.deepEqual(saved(), { old: x, new: y, copy: x });

  forgetTaskApps(['old', 'none']);
  await settle();
  assert.deepEqual(saved(), { new: y, copy: x });
  assert.deepEqual(JSON.parse(disk.get('dayframe-task-pomodoro-v1')!), { new: short, copy: long });
  setTaskPomo('new', undefined);
  await settle();
  assert.deepEqual(taskPomos.get(), { copy: long });
  setTaskApp('new', undefined);
  assert.deepEqual(taskApps.get(), { copy: x });

  await resetAccountLocalStores();
  assert.deepEqual([taskApps.get(), saved(), taskPomos.get()], [{}, null, {}]);
});

test('에일리 links an installed app to a task, clears it, and never auto-adds with an unknown one', () => {
  const ctx = { listNames: [], taskIds: ['t'], habitIds: [], today: Temporal.PlainDate.from('2026-12-23'),
    installedApps: [{ package: 'com.ridi.books', label: '리디북스' }] };
  const parse = (kind: string, target_id: string, params: Record<string, string>) => parseCommandReply({
    intent: 'apply', reply: 'ok', actions: [{ kind, target_id, params: Object.entries(params).map(([key, value]) => ({ key, value })) }],
  }, ctx);
  const ridi = { app: 'com.ridi.books', appLabel: '리디북스' };
  const added = parse('add_task', '', { title: '책 읽기', task_app: '리디북스' });
  assert.deepEqual([added?.actions[0].taskApp, added?.autoAdd], [ridi, true]);
  assert.deepEqual(parse('update_task', 't', { task_app: 'com.ridi.books' })?.actions[0].taskApp, ridi);
  assert.equal(parse('update_task', 't', { task_app: 'clear' })?.actions[0].taskApp, 'clear');
  assert.equal(parse('update_task', 't', { task_app: '없는 앱' })?.actions.length, 0);
  assert.equal(parse('update_task', 't', { priority: '1' })?.actions[0].taskApp, undefined);
  const unknown = parse('add_task', '', { title: '책 읽기', task_app: '없는 앱' });
  assert.equal(unknown?.actions[0].taskApp, undefined);
  assert.equal(unknown?.autoAdd, undefined);
});

test('a copied task keeps its app and its subtasks\' apps for pasting', () => {
  const task = (id: string) => ({ id, title: id, notes: null, priority: 4, timezone: 'Asia/Seoul', position: 1, due_at: null, all_day: false,
    completed_at: null, project_id: null, section_id: null, duration_minutes: null, recurrence_rule: null, recurrence_mode: 'schedule',
    recurrence_local_time: null }) as unknown as Parameters<typeof snapshotTask>[0];
  const app = { app: 'x' };
  const copy = snapshotTask(task('a'), { appOf: id => (id === 'c' ? undefined : app), subtasks: [task('b'), task('c')] });
  assert.deepEqual([copy.app, copy.subtasks[0].app, 'app' in copy.subtasks[1]], [app, app, false]);
});
