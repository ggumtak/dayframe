import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createInitialAskChatState, MAX_MESSAGES_PER_ROOM } from '../ai/askChatModel.ts';
import { parseDiaryMap, parseMistakeStoreState } from '../diary/model.ts';
import { defaultFocusPrefs } from '../focus/model.ts';
import { preferenceKeys } from '../settings/preferenceFields.ts';
import { DEFAULT_PERSONAL_PREFS } from '../settings/prefs.ts';
import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';
import { askChatKey, diaryKey, legacyMemoCopiesKey, mistakeMemoKey, recordKeys, rewriteKey, weeklyMemoKey } from '../sync/records.ts';
import { mergeDevice, sanitizeDevice, transferableDeviceKey } from './device.ts';

const personal = 'dayframe-personal-prefs-v1';
const habits = 'dayframe-habit-meta-v1';
const reminders = 'dayframe-reminder-overrides';
const order = 'dayframe-habit-order-v1';
const mistakes = 'dayframe-mistake-notes-v1';
const day = '2026-12-12';
const json = JSON.stringify;

test('only reviewed record and preference keys are transferable, even from old files', () => {
  for (const key of preferenceKeys) assert.equal(transferableDeviceKey(key), true, key);
  assert.deepEqual(recordKeys.filter(k => !transferableDeviceKey(k)), [
    'dayframe-focus-guard-v1', 'dayframe-focus-session-mod', 'dayframe-focus-rest-v1', 'dayframe-routine-apps-v1',
    'dayframe-task-apps-v1',
  ]);
  const excluded = [
    'dayframe-auth', 'dayframe-auth-code-verifier', 'dayframe-future-credentials', 'dayframe-backup-folder',
    'dayframe-notification-permission-asked', 'dayframe-notification-actions', 'dayframe-widget', 'dayframe-query-cache', 'dayframe-last-backup/account-a',
    'dayframe-routine-active-meta-v1', 'dayframe-pending-deletes-v1', 'dayframe-account', 'dayframe-focus-rest-v1',
    'dayframe-routine-apps-v1', 'account-sync/local/account-b/' + diaryKey, 'record-parts/' + diaryKey + '/0',
    'local/bucket-v2/account-b', 'dayframe-bucket-v1',
    'constructor', 'toString', '__proto__',
  ];
  const unsafe = Object.fromEntries(excluded.map(key => [key, 'private']));
  assert.deepEqual(sanitizeDevice(unsafe), {});
  assert.deepEqual(mergeDevice({}, unsafe), {});
});

test('every transferable store round-trips, including sparse legacy rows with no explicit empty fields', () => {
  const item = { id: 'i', name: '목록', title: '책 읽기', text: '한 줄', createdAt: day, kind: 'resolve' };
  const fixture = {
    theme: 'dark', accent: 'amber', 'haptics-enabled': '1', 'today-view': 'matrix', 'today-sort': 'manual',
    'today-group': 'time', 'today-done': 'closed', 'upcoming-view': 'month', 'list-scope': 'view:s1', 'list-sort': 'title',
    'list-done-window': 'all', 'matrix-scope': 'all', 'matrix-collapsed': 'q3,q4', 'diary-section': 'insight',
    'diary-observed-from': '2026-11-02', 'workout-rest': '120',
    'personal-prefs-v1': DEFAULT_PERSONAL_PREFS, 'tab-bar-v1': DEFAULT_TAB_BAR, 'focus-prefs': defaultFocusPrefs,
    'ai-prefs-v1': { dayStart: 60, dayEnd: 1200 }, 'reminder-settings': { enabled: true, briefingHour: null },
    'diary-entries-v1': { [day]: { content: '기록' } }, 'mistake-notes-v1': { entries: [{ id: 'e', rawText: '회고', date: day }] },
    'diary-rewrites-v1': { [day]: { original: '원문', rewrite: '한 줄' } },
    'mistake-weekly-memos-v1': { [day]: { content: '이번 주' } }, 'mistake-memo-copies-v1': ['다른 메모'],
    'schedule-feedback-v1': { [day]: { content: '오늘 일정', otherTexts: ['다른 기록'] } },
    'resolution-lines-v1': { [day]: { edits: [{ id: 'e', resolutionId: 'r', situation: '회의가 길어질', action: '물을 마셨다', kept: true, at: day + 'T12:00:00.000Z' }] } },
    'mistake-memo-v1': json('계획'), 'ask-chat-v1': [{ id: 'm', text: '안녕', at: 1, role: 'user' }],
    'habit-meta-v1': { h: { timeOfDay: 'morning' } }, 'project-meta-v1': { p: { color: 'red', icon: 'hash' } },
    'task-links-v1': { a: { kind: 'task', id: 'b' } }, 'task-pomodoro-v1': { a: { focus: 50, rest: 10, rounds: 2 } }, 'reminder-overrides': { tasks: { t: 10 }, habits: { h: '18:30' } },
    'focus-meta-v1': { modes: { m: 'timer' } }, 'daily-focus-v1': { date: day, mitIds: ['t'] },
    'ai-review-v1': { createdAt: day, model: 'claude-haiku-5-5', usage: { input: 1, output: 1 },
      range: { from: day, to: day }, review: { headline: '회고' } },
    'today-folded': { date: day, keys: ['morning'] }, 'day-type-v1': { kinds: { [day]: 'rest' }, week: { 1: 'work' } },
    'pomodoro-progress-v1': { date: day, groups: {}, habits: { h: { completedSets: 1, totalSets: 3 } } },
    'pomodoro-rotations-v1': [{ ...item, items: [{ name: '가' }, { name: '나' }], focus: 25, rest: 5, repeatMode: 'loop' }],
    'habit-order-v1': ['h'], 'today-order-v1': ['t'], 'recent-searches-v1': ['한글'], 'dismissed-completions-v1': ['t|time'],
    'routine-durations-v1': [7, 12], 'saved-filters-v1': [item], 'insights-v1': [item],
    'active-resolution-v1': { id: item.id, at: '2026-12-12T09:00:00.000Z' }, 'break-ideas-v1': [item],
    'checklist-templates': [{ ...item, items: ['작업'] }], 'last-tab-v1': 'habits', 'onboarding-dismissed-v1': '1',
  };
  const device = Object.fromEntries(Object.entries(fixture).map(([key, v]) => ['dayframe-' + key, typeof v === 'string' ? v : json(v)]));
  const clean = sanitizeDevice(device);
  assert.deepEqual(Object.keys(clean).sort(), [...preferenceKeys, ...recordKeys].filter(transferableDeviceKey).sort());
  const lines = 'dayframe-resolution-lines-v1';
  // A line comes in as an edit of its own.
  assert.deepEqual(mergeDevice({}, clean), { ...clean, [lines]: clean[lines].replace('"id":"e"', '"id":"file-e"') });
  assert.deepEqual(mergeDevice(clean, device), {});
  assert.deepEqual(mergeDevice(device, clean), {});
});

test('the old diary section round-trips unchanged and cannot replace a current choice', () => {
  const key = 'dayframe-diary-section';
  const old = { [key]: 'box' };
  assert.deepEqual(sanitizeDevice(old), old);
  assert.deepEqual(mergeDevice({}, sanitizeDevice(old)), old);
  assert.deepEqual(mergeDevice({ [key]: 'note' }, old), {});
  assert.deepEqual(sanitizeDevice({ [key]: 'unknown' }), {});
});

test('rewrite backups round-trip a standalone line and restore missing lines once without replacing local writing', () => {
  const happiness = { text: '따뜻한 물', updatedAt: day };
  const entry = { original: '원문', rewrite: '한 줄' };
  const file = (item: object) => ({ [rewriteKey]: json({ [day]: item }) });
  const only = file({ date: day, deletedIds: [], happiness });
  assert.deepEqual(sanitizeDevice(only), only);
  assert.deepEqual(mergeDevice({}, only), only);
  for (const [current, incoming] of [
    [file(entry), only], [only, file(entry)], [file(entry), file({ ...entry, happiness })],
    [file({ ...entry, happiness }), file({ ...entry, rewrite: '다른 글' })],
  ]) {
    const restored = mergeDevice(current, incoming);
    const row = JSON.parse(restored[rewriteKey])[day];
    assert.deepEqual(row.happiness, happiness);
    assert.equal(row.rewrite, entry.rewrite);
    assert.equal(row.more, undefined);
    assert.deepEqual(mergeDevice(restored, incoming), {});
  }
  assert.deepEqual(mergeDevice(file({ ...entry, happiness }), file(entry)), {});
  const cleared = file({ ...entry, happiness: { text: '', updatedAt: day } });
  const restored = mergeDevice(cleared, only);
  const line = JSON.parse(restored[rewriteKey])[day].happiness;
  assert.equal(line.text, happiness.text);
  assert.ok(Date.parse(line.updatedAt) > Date.parse(day));
  assert.deepEqual(mergeDevice(restored, only), {});
});

test('rewrite transfer filters bad days and private extras, retains whole pairs, and is additive on retry', () => {
  const other = { original: '파일 원문', rewrite: '파일 한 줄' };
  const early = '2026-12-10';
  const raw = {
    'dayframe-diary-section': 'rewrite',
    [rewriteKey]: json({
      [day]: { ...other, unknown: 'private', otherVersions: [null, other] },
      [early]: { original: '앞날의 원문', rewrite: '', draft: '작성 중' },
      '2026-02-30': other, '2026-11-01': { original: 3, rewrite: '잘못된 글' },
    }),
  };
  const clean = sanitizeDevice(raw);
  assert.equal(clean['dayframe-diary-section'], 'rewrite');
  assert.equal(clean[rewriteKey].includes('private'), false);
  assert.deepEqual(Object.keys(JSON.parse(clean[rewriteKey])).sort(), [early, day]);
  const current = { [rewriteKey]: json({ [day]: { original: '내 원문', rewrite: '내 한 줄' } }) };
  const restored = mergeDevice(current, raw);
  const map = JSON.parse(restored[rewriteKey]);
  assert.equal(map[day].original, '내 원문');
  assert.equal(map[day].rewrite, '내 한 줄');
  assert.deepEqual(map[day].otherVersions, [other]);
  assert.equal(map[early].draft, '작성 중');
  assert.deepEqual(mergeDevice(restored, raw), {});
  const local = { original: '오늘 원문', rewrite: '', draft: '아직 쓰는 중', futureField: true };
  const withDraft = mergeDevice({ [rewriteKey]: json({ [day]: local }) }, raw);
  assert.deepEqual(JSON.parse(withDraft[rewriteKey])[day], { ...local, otherVersions: [other] });
  assert.deepEqual(mergeDevice(withDraft, raw), {});
  assert.deepEqual(sanitizeDevice({ [rewriteKey]: '{' }), {});
});

test('keep portable preferences only, preserving existing choices and ignoring nested secrets and file references', () => {
  const incoming = {
    'dayframe-theme': 'dark',
    'dayframe-focus-prefs': json({ autoNextFocus: false, endsAt: 1, dndGranted: true }),
    'dayframe-ai-prefs-v1': json({ model: 'claude-opus-5-5', apiKey: 'private', dayStart: 540, dayEnd: 1200 }),
    'dayframe-reminder-settings': json({ enabled: true, soundUri: 'content://private', permission: true }),
    'dayframe-tab-bar-v1': json({ hidden: ['diary'], grant: true }),
    [personal]: json({
      completionEffect: 'ailey', quickAddKeepOpen: true, quickAddPresets: ['내일'], focusSound: 'file:///private',
      quickAddDefaultProjectId: 'content://private', refresh_token: 'private', density: { token: 'private' },
    }),
  };
  const clean = sanitizeDevice(incoming);
  assert.deepEqual(JSON.parse(clean[personal]), { completionEffect: 'ailey', quickAddKeepOpen: true, quickAddPresets: ['내일'] });
  assert.deepEqual(JSON.parse(clean['dayframe-tab-bar-v1']), { hidden: ['diary'] });
  assert.deepEqual(JSON.parse(clean['dayframe-reminder-settings']), { enabled: true });
  assert.deepEqual(JSON.parse(clean['dayframe-focus-prefs']), { autoNextFocus: false });
  assert.deepEqual(JSON.parse(clean['dayframe-ai-prefs-v1']), { model: 'claude-opus-5-5', dayStart: 540, dayEnd: 1200 });
  assert.deepEqual(sanitizeDevice(clean), clean);
  const local = { 'dayframe-theme': 'light', [personal]: json({ completionEffect: 'off', quickAddPresets: [] }) };
  const writes = mergeDevice(local, incoming);
  assert.equal(writes['dayframe-theme'], undefined);
  assert.deepEqual(JSON.parse(writes[personal]), { completionEffect: 'off', quickAddKeepOpen: true, quickAddPresets: [] });
  assert.deepEqual(mergeDevice({ ...local, ...writes }, incoming), {});
});

test('the diary start date keeps a cleared choice and never replaces one made here', () => {
  const key = 'dayframe-diary-observed-from';
  assert.deepEqual(sanitizeDevice({ [key]: '' }), { [key]: '' });
  assert.deepEqual(mergeDevice({}, { [key]: '' }), { [key]: '' });
  for (const bad of ['2026-02-30', '어제', '2026-12-20T00:00']) assert.deepEqual(sanitizeDevice({ [key]: bad }), {});
  assert.deepEqual(mergeDevice({ [key]: '' }, { [key]: '2026-11-02' }), {});
});

test('habit metadata, Pomodoro subjects and historical modes survive without launching apps or reviving sessions', () => {
  const subjects = [{ name: '독서', app: 'private', appLabel: 'private', habitId: 'h' }, { name: '일기', minutes: 10 }];
  const incoming = {
    [habits]: json({ h: { timeOfDay: 'morning', quote: '출발', app: 'private', appLabel: 'private',
      pomodoro: { focus: 20, rest: 3, subjects }, token: 'private' } }),
    'dayframe-pomodoro-rotations-v1': json([{ id: 'r', name: '교대', items: subjects, focus: 30, rest: 5, repeatMode: 'loop' }]),
    'dayframe-focus-meta-v1': json({ active: { id: 'private' }, modes: { one: 'timer' } }),
    'dayframe-day-type-v1': json({ auto: ['h|' + day], week: { 1: 'work' }, kinds: { [day]: 'rest' } }),
  };
  const clean = sanitizeDevice(incoming);
  assert.doesNotMatch(json(clean), /private/);
  const expected = [{ name: '독서', habitId: 'h' }, { name: '일기', minutes: 10 }];
  assert.deepEqual(JSON.parse(clean[habits]).h.pomodoro.subjects, expected);
  assert.deepEqual(JSON.parse(clean['dayframe-pomodoro-rotations-v1'])[0].items, expected);
  assert.deepEqual(JSON.parse(clean['dayframe-focus-meta-v1']), { modes: { one: 'timer' } });
  assert.deepEqual(JSON.parse(clean['dayframe-day-type-v1']).auto, []);
  assert.deepEqual(mergeDevice({}, incoming), clean);
});

test('a second import preserves destination-only app links, nested reminders, existing order and active state', () => {
  const current = {
    [habits]: json({ h: { app: 'local', quote: '유지' }, old: { timeOfDay: 'evening' } }),
    [order]: json(['old', 'h']),
    [reminders]: json({ tasks: { t: 'off' }, habits: { h: '07:10' } }),
    'dayframe-focus-meta-v1': json({ active: { id: 'local' }, modes: { t: 'timer' } }),
  };
  const incoming = {
    [habits]: json({ h: { quote: '충돌', app: 'other', emoji: '☕' }, next: { timeOfDay: 'afternoon', days: 'work', weekdays: [1, 3] } }),
    [order]: json(['h', 'next', 'old', 'next']),
    [reminders]: json({ tasks: { t: 10, t2: 5 }, habits: { h: '19:20', next: '13:00' } }),
    'dayframe-focus-meta-v1': json({ modes: { next: 'stopwatch' } }),
  };
  const writes = mergeDevice(current, incoming);
  assert.deepEqual(JSON.parse(writes[habits]), {
    h: { app: 'local', quote: '유지', emoji: '☕' }, old: { timeOfDay: 'evening' },
    next: { timeOfDay: 'afternoon', days: 'work', weekdays: [1, 3] },
  });
  assert.deepEqual(JSON.parse(writes[order]), ['old', 'h', 'next']);
  assert.deepEqual(JSON.parse(writes[reminders]), { tasks: { t: 'off', t2: 5 }, habits: { h: '07:10', next: '13:00' } });
  assert.deepEqual(JSON.parse(writes['dayframe-focus-meta-v1']), { active: { id: 'local' }, modes: { t: 'timer', next: 'stopwatch' } });
  assert.deepEqual(mergeDevice(writes, incoming), {});
});

test('conflicting timing and placement modes cannot override an existing habit indirectly', () => {
  const current = { [habits]: json({ h: { minutes: 8, timeOfDay: 'morning', weekdays: [1] } }) };
  const incoming = { [habits]: json({ h: { pomodoro: { focus: 20, rest: 5 }, after: 'another', days: 'work' } }) };
  assert.deepEqual(mergeDevice(current, incoming), {});
});

test('the daily rewrite reminder travels with habit timing and respects an explicit local off choice', () => {
  const enabled = { [reminders]: json({ tasks: {}, habits: {}, rewriteTime: '21:30' }) };
  assert.deepEqual(sanitizeDevice(enabled), enabled);
  const off = { [reminders]: json({ tasks: {}, habits: {}, rewriteTime: null }) };
  assert.deepEqual(mergeDevice(off, enabled), {});
  assert.deepEqual(sanitizeDevice({ [reminders]: json({ rewriteTime: '25:00' }) }), {});
});

test('diary collisions become alternate texts, with no duplicate mistakes, weekly reviews or conflict copies on retry', () => {
  const current = {
    [diaryKey]: json({ [day]: { content: '기존', otherTexts: ['이전'] } }),
    [mistakes]: json({ entries: [{ id: 'one', date: day, rawText: '원문' }], reviews: { [day]: { weeklyCommitment: '내 다짐' } } }),
    [mistakeMemoKey]: json('기존 메모'),
  };
  const incoming = {
    [diaryKey]: json({ [day]: { content: '파일', otherTexts: ['이전', '다른 기록'] }, '2026-12-11': { content: '전날' } }),
    [mistakes]: json({ entries: [{ id: 'one', date: day, rawText: '수정' }, { id: 'two', date: day, rawText: '추가' }],
      reviews: { [day]: { weeklyCommitment: '충돌' }, '2026-12-05': { weeklyCommitment: '지난주' } } }),
    [mistakeMemoKey]: json('가져온 메모'),
  };
  const writes = mergeDevice(current, incoming);
  const diary = parseDiaryMap(writes[diaryKey]);
  assert.equal(diary[day].content, '기존');
  assert.deepEqual(diary[day].otherTexts, ['이전', '다른 기록', '파일']);
  assert.equal(diary['2026-12-11'].content, '전날');
  const state = parseMistakeStoreState(writes[mistakes]);
  assert.deepEqual(state.entries.map(row => row.rawText), ['원문', '추가']);
  assert.equal(state.reviews[day].weeklyCommitment, '내 다짐');
  assert.equal(state.reviews['2026-12-05'].weeklyCommitment, '지난주');
  assert.equal(writes[mistakeMemoKey], undefined);
  assert.deepEqual(JSON.parse(writes[legacyMemoCopiesKey]), ['가져온 메모']);
  assert.deepEqual(mergeDevice({ ...current, ...writes }, incoming), {});
});

test('adding messages never evicts old messages at the room limit or strips one-time attachment privacy', () => {
  const local = createInitialAskChatState();
  const incoming = createInitialAskChatState();
  for (let i = 0; i < MAX_MESSAGES_PER_ROOM; i++) {
    local.rooms[0].messages.push({ id: String(i), role: 'user', at: i, text: '기존' });
  }
  incoming.rooms[0].messages.push({ id: 'new', role: 'assistant', at: 300, text: '답변', localOnly: true });
  assert.deepEqual(mergeDevice({ [askChatKey]: json(local) }, { [askChatKey]: json(incoming) }), {});
  const clean = sanitizeDevice({ [askChatKey]: json(incoming) });
  assert.equal(JSON.parse(clean[askChatKey]).rooms[0].messages[0].localOnly, true);
});

test('a malformed file row or damaged destination does not overwrite or pollute other data', () => {
  const untrusted = {
    [habits]: '{"__proto__":{"emoji":"bad"},"constructor":{"quote":"bad"},"h":{"emoji":"🙂"}}',
    [order]: '{broken',
    [diaryKey]: '{"2026-02-30":{"content":"bad"}}',
    'dayframe-theme': 'file:///secret',
  };
  assert.deepEqual(sanitizeDevice(untrusted), { [habits]: json({ h: { emoji: '🙂' } }) });
  assert.deepEqual(mergeDevice({ [habits]: 'unreadable' }, untrusted), {});
  assert.equal(Object.hasOwn(Object.prototype, 'emoji'), false);
});

test('weekly memo imports validate dates, preserve differing text as copies and never duplicate on retry', () => {
  const current = { [weeklyMemoKey]: json({ [day]: { content: '내 글', otherTexts: ['사본'] } }) };
  const file = { [weeklyMemoKey]: json({
    [day]: { content: '백업', otherTexts: ['사본', '추가', false], private: '비밀' },
    '2026-12-05': { content: '전 주' }, '2026-12-06': { content: '일요일' }, invalid: {},
  }) };
  const restored = mergeDevice(current, file);
  assert.deepEqual(JSON.parse(restored[weeklyMemoKey]), {
    [day]: { content: '내 글', otherTexts: ['사본', '추가', '백업'] }, '2026-12-05': { content: '전 주' },
  });
  assert.deepEqual(mergeDevice(restored, file), {});
  assert.deepEqual(sanitizeDevice({ [weeklyMemoKey]: '{' }), {});
});

test('backup preserves legacy skin startup, slot and sparse visibility without inserting defaults', () => {
  for (const order of [['focus', 'skin', 'diary'], ['habits', 'workout']]) {
    const raw = {
      'dayframe-last-tab-v1': 'skin',
      [personal]: json({ startupTab: 'skin' }),
      'dayframe-tab-bar-v1': json({ order, hidden: ['skin'], skinHidden: true }),
    };
    assert.deepEqual(sanitizeDevice(raw), raw);
  }
});

test('evening drafts travel in device backups additively, and an unreadable one is left out alone', () => {
  const key = 'dayframe-planning-drafts-v1/2026-12-21';
  const task = '00000000-0000-4000-8000-000000000001';
  const draft = { version: 1, date: '2026-12-21', dayKind: null, mitIds: [task], occurrences: [{ id: task, due: '2026-12-21T00:00:00Z' }],
    updatedAt: '2026-12-20T13:00:00.000Z', writeId: '00000000-0000-4000-8000-000000000002' };
  const newer = 'dayframe-planning-drafts-v1/2026-12-22';
  const clean = sanitizeDevice({ [key]: JSON.stringify(draft), [newer]: JSON.stringify({ version: 2 }) });
  assert.deepEqual(clean, { [key]: JSON.stringify(draft) });
  assert.deepEqual(mergeDevice({}, clean), clean);
  // A draft already on this phone is kept.
  assert.deepEqual(mergeDevice({ [key]: JSON.stringify({ ...draft, mitIds: [], occurrences: [] }) }, clean), {});
});

test('list defaults survive backup only as booleans', () => {
  const key = 'dayframe-project-meta-v1';
  const value = { one: { color: 'red', icon: 'hash', pinned: true, checkOnlyDefault: true }, two: { icon: 'hash', checkOnlyDefault: 'true' } };
  assert.deepEqual(JSON.parse(sanitizeDevice({ [key]: json(value) })[key]), { one: value.one, two: { icon: 'hash' } });
});

test('import restores a choice independently of existing IDs and keeps a local choice or clear', () => {
  const key = 'dayframe-insights-v1', marker = 'dayframe-active-resolution-v1';
  const at = '2026-12-12T09:00:00.000Z';
  const row = { id: 'r', kind: 'resolve', text: 'read', createdAt: day };
  const restored = mergeDevice({}, {
    [key]: json([{ ...row, activeResolutionAt: at, secret: true }]), [marker]: json({ id: 'r', at, secret: true }),
  });
  assert.deepEqual(restored, { [key]: json([row]), [marker]: json({ id: 'r', at }) });
  assert.deepEqual(mergeDevice({ [key]: json([row]) }, restored), { [marker]: restored[marker] });
  for (const id of ['local', null]) {
    assert.deepEqual(mergeDevice({ ...restored, [marker]: json({ id, at }) }, restored), {});
  }
  assert.deepEqual(sanitizeDevice({ [marker]: json({ id: 'r', at: 'bad' }) }), {});
});
