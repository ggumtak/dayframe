import { defaults as meditationDefaults } from '../../../../../packages/shared/meditation.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { exerciseInfo, openDraft, routinesKey } from '../../../../../packages/shared/workout.ts';
import { book as readingBook } from '../../../../../tests/readingFixtures.ts';
import { readingAttachment } from '../reading/assistant.ts';
import { saveReading } from '../reading/state.ts';
import { diaryAttachment } from '../diary/handoff.ts';
import { addMistakeEntry, EMPTY_MISTAKE_STATE, parseDiaryMap, upsertDiaryEntry } from '../diary/model.ts';
import { SECTION_OPTIONS } from '../diary/sections.ts';
import { DEFAULT_TAB_BAR, setTabHidden } from '../settings/tabBar.ts';
import { history, saveEntry, saveLive, saveTip, tipsOf } from '../workout/state.ts';
import { appGuide, guideMatches, guideRoute, screenTitle } from './appGuide.ts';
import { buildDeleteConfirmCopy, isDeleteAction, isIrreversibleDeleteAction, keptLocal, requiresDeleteConfirmation } from './commandMeta.ts';
import { parseCommandReply } from './schemas.ts';
import { applyWorkoutEdit, workoutAttachment } from './workoutWriting.ts';
import { programAttachment } from './programWriting.ts';
import { outcomeMessage, parseAskChatState } from './askChatModel.ts';
import { appsForPrompt } from './installedApps.ts';
import { commandUserParts, fromChat, needsScheduleFeedback, planUser } from './prompts.ts';
import { nowContext } from './time.ts';
import { planningAssist } from './planningCommands.ts';
import type { Habit } from '../../lib/shared.ts';
import { parseRoutine } from '../../../../../packages/shared/skincare.ts';
import { previousRoutines } from './routineEditing.ts';
import { skinAttachment } from './skinEditing.ts';
import { createDirectoryReader, attachmentExcerpt, parseWorkspaceOperation, planChanged, unseenText, type Workspace, WORKSPACE_KINDS, type WorkspaceKind, workspacePrompt } from './workspaceCommands.ts';

const today = Temporal.PlainDate.from('2026-12-12');
const date = today.toString();
const nowIso = date + 'T10:00:00Z', lineAt = date + 'T10:00:00.000Z';
const tabs = setTabHidden(DEFAULT_TAB_BAR, 'diary', true);
const diary = upsertDiaryEntry({}, date, '개인 일기 원문', nowIso)[date];
const workspace: Workspace = {
  origin: { screen: 'inbox', taskIds: ['t'], view: '업무 </screen_state>' }, guide: appGuide(tabs, true), tabs,
  tasks: [{ id: 't', name: '보고서' }], lists: [{ id: 'p', name: '업무' }], habits: [{ id: 'h', name: '독서' }],
  focus: { paused: false, rest: false, mode: 'timer', minutes: 30, count: 2, totalMinutes: 60 },
  filters: [{ id: 'f', name: '필터', icon: 'flag', quickFilters: ['p1'], query: '', pinned: true, includeCompleted: false }],
  diaries: [diary],
  mistakes: addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'm', date, rawText: '개인 실수 원문', nowIso }).entries,
  insights: [{ id: 'i', text: '몸을 잘 돌보기', kind: 'resolve', createdAt: nowIso }], allInsights: [{ id: 'i', text: '몸을 잘 돌보기', kind: 'resolve', createdAt: nowIso }],
  dayData: { calendar: { kinds: {}, week: {}, auto: [], custom: [{ id: 'x', label: 'X' }] }, meta: {} },
  shareWriting: false,
};
const hiddenWork = { ...workspace, dayData: { ...workspace.dayData!, calendar: { ...workspace.dayData!.calendar, hiddenBuiltins: ['work' as const] } } };
const twoTypes = { ...workspace, dayData: { ...workspace.dayData!, calendar: { ...workspace.dayData!.calendar, custom: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }] } } };
const running = { ...workspace, focus: { ...workspace.focus, id: 'session' } };
const startable = { ...workspace, taskRun: { key: 'snapshot', current: 'A', next: 'A', count: 2, active: false, canStart: true } };
const inRun = { ...running, taskRun: { ...startable.taskRun, active: true, next: 'B' } };
const planning: Workspace = { ...workspace, planning: { date, hour: 4, enabled: true, status: 'pending' } };
// E: planning roles, drafts and day-type undo. Fixture ids only.
const morningId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const eveningId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const freeId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const habitRow = (id: string, name: string, patch: Partial<Habit> = {}) => ({ id, name, cadence: 'daily', target_count: 1,
  timezone: 'UTC', start_date: '2020-01-01', archived_at: null, ...patch }) as Habit;
const tomorrow = today.add({ days: 1 }).toString();
const review = { date, writeId: 'draft-w', items: [], ids: ['t'], newTimed: [], focus: { before: [], conflict: false },
  kind: { draft: null, calendar: 'work', manual: null, state: 'calendar' as const, active: ['work'] } };
const assist = (patch: Partial<Parameters<typeof planningAssist>[0]> = {}) => planningAssist({
  date, tomorrow, bindings: { version: 1, morningHabitId: morningId, eveningHabitId: eveningId },
  habits: [habitRow(morningId, '아침 정리'), habitRow(eveningId, '저녁 정리'), habitRow(freeId, '물'),
    habitRow('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '주간', { cadence: 'weekly' })],
  feedback: [{ owner: 'paper', date, text: '' }],
  schedules: {}, history: () => [],
  draft: { ready: true, tasks: [{ id: 't', name: '보고서', due: tomorrow + 'T01:00:00Z' }], kinds: [{ id: 'work', label: '출근' }] },
  accept: { writeId: 'draft-w', review, settled: false },
  ...patch,
});
const planned: Workspace = { ...planning, planningAssist: assist(),
  dayUndo: { available: true, revision: 3, results: [{ source: 'x', name: 'X', target: 'work', targetName: '출근', builtin: false,
    habits: [], dates: [], weekdays: [] } as never] } };
const paperTime = Date.parse(date + 'T01:00:00Z');
const book = saveEntry(new Map(), {
  id: 'paper', name: '종이하늘', start: paperTime, end: paperTime + 60000,
  blocks: [[['별 접기', [['', '7', 60, true]]]]],
});
const attached = { ...workspace, attachment: workoutAttachment(book, 'paper-owner', date, 'Asia/Seoul', 0) };
const paused = { ...running, focus: { ...running.focus, paused: true } };
const make = (kind: string, id = '', params: Record<string, string> = {}) => ({
  kind, target_id: id, params: Object.entries(params).map(([key, value]) => ({ key, value })),
});
const parse = (actions: ReturnType<typeof make>[], w: Workspace = workspace, intent = 'apply') =>
  parseCommandReply({ intent, reply: '준비했습니다.', actions }, {
    listNames: ['업무'], projectIds: ['p'], taskIds: ['t'], habitIds: ['h'], today, workspace: w,
  })!;

test('record proposals show all proposed writing before applying it', () => {
  const text = '아침 루틴을 확인하지 않고 미뤘습니다. '.repeat(4) + '끝';
  const plan = '일어나자마자 먼저 확인하기. '.repeat(5) + '마지막';
  const { actions } = parse([
    make('update_insight', 'i', { insight_text: text }),
    make('add_mistake', '', { mistake_text: text }),
    make('update_mistake', 'm', { mistake_text: text, fix_plan: plan }),
  ], { ...workspace, shareWriting: true });
  assert.deepEqual(actions.map(a => a.operation?.detail), [text, text, text + ' · 개선 계획 ' + plan]);
});

test('text the assistant did not see whole is never replaced, and the reply says why', () => {
  const long = '가'.repeat(700) + ' 끝 문장', week = '2026-12-12';
  const shared: Workspace = { ...workspace, shareWriting: true, newId: () => 'new', commitments: { [week]: long },
    mistakes: Array.from({ length: 8 }, (_, i) => ({ ...workspace.mistakes[0], id: 'm' + i, rawText: long + i, fixPlan: long })) };
  const state = JSON.parse(workspacePrompt(shared).split('<screen_state>\n')[1].split('\n</screen_state>')[0]);
  // What may be written back is sent whole.
  assert.equal(state.weekCommitments[week], long);
  assert.deepEqual([state.mistakes[6].text, state.mistakes[6].plan, state.mistakes[7].text], [long + 6, long, undefined]);
  assert.equal(JSON.parse(workspacePrompt({ ...shared, diaries: [{ ...diary, content: '가'.repeat(1601) }] })
    .split('<screen_state>\n')[1].split('\n</screen_state>')[0]).diaries[0].text, '가'.repeat(1600) + '…(cut)');
  const commit = make('set_week_commitment', '', { commitment: long + ' 물도 마시기' });
  assert.equal(parse([commit], shared).actions.length, 1);
  const hidden = { ...shared, shareWriting: false };
  const old = { ...shared, commitments: { [week]: '지금', '2026-12-19': 'b', '2026-12-26': 'c', '2027-01-02': 'd' } };
  const insights = [{ ...workspace.insights[0], text: long }];
  for (const [raw, w, why] of [
    [commit, hidden, /다음 주 한 가지 다짐/], [make('set_week_commitment', '', { commitment: 'clear' }), hidden, /다음 주 한 가지 다짐/], [commit, old, /다음 주 한 가지 다짐/],
    [make('update_mistake', 'm0', { mistake_text: '새 글' }), hidden, /실수노트/], [make('update_mistake', 'm0', { fix_plan: '새 계획' }), hidden, /실수노트/],
    [make('update_mistake', 'm7', { mistake_text: '새 글' }), shared, /실수노트/], [make('update_insight', 'i', { insight_text: '새 글' }), { ...shared, insights }, /깨달음/],
  ] as const) {
    const result = parse([raw], w);
    assert.deepEqual(result.actions, [], raw.kind);
    assert.match(result.reply!, why);
  }
  // Nothing is replaced here.
  assert.equal(parse([commit], { ...hidden, commitments: {} }).actions.length, 1);
  assert.equal(parse([make('update_mistake', 'm0', { reviewed: 'true' }), make('update_insight', 'i', { pinned: 'true' })], { ...hidden, insights }).actions.length, 2);
});

test('screen finder and AI use the actual tab order, visibility and registered screens', () => {
  const guide = appGuide({ ...tabs, order: ['focus', 'habits', 'diary', 'inbox', 'upcoming', 'growth', 'workout'] }, true);
  assert.deepEqual(guide.slice(0, 5).map(s => s.id), ['index', 'focus', 'habits', 'inbox', 'upcoming']);
  assert.equal(guide[5].id, 'growth');
  assert.equal(guide[6].id, 'workout');
  assert.match(guide[7].location, /숨긴/);
  assert.ok(guideMatches(guide, '앱 업 데 이 트').some(s => s.id === 'settings.appUpdate'));
  assert.ok(guideMatches(guide, '독서 목표').some(s => s.id === 'reading' && s.route === '/reading'));
  assert.equal(guideMatches(guide, '습관 알림 시간')[0]?.id, 'settings.reminders');
  assert.ok(guideMatches(guide, '일기 AI').some(s => s.id === 'thought'));
  assert.deepEqual(guideMatches(guide, '일기 위젯없음'), []);
  assert.ok(!appGuide(tabs, false).some(s => s.id === 'settings.focusBlock'));
  const skin = guideMatches(guide, 'skincare').find(s => s.id === 'skin')!;
  assert.equal(skin.location, '습관 → 피부');
  assert.match(guideRoute(skin, date), /^\/habits\?section=skin&at=/);
  assert.equal(guide.length, new Set(guide.map(s => s.id)).size);
  for (const item of guide) {
    const path = item.route.split('?')[0];
    assert.ok([path, path + '/index', '/(tabs)' + path, '/(tabs)' + path + 'index'].some(p =>
      existsSync(new URL('../../app' + p + '.tsx', import.meta.url))), item.route);
  }
  assert.match(guideRoute(guide.find(s => s.id === 'upcoming')!, date), /^\/upcoming\?view=month&date=2026-12-12&at=/);
});

test('writing beside an insight and the evening lines reach the prompt, and are replaced, only with 일기·돌아보기', () => {
  const lines = { '2026-12-11': { edits: [{ id: 'e', resolutionId: 'i', situation: '비밀 상황', action: '', kept: true, at: lineAt }] } };
  const quiet: Workspace = { ...workspace, insights: [{ ...workspace.insights[0], moment: '비밀 순간' }], planningAssist: { ...planned.planningAssist!, resolutionLines: lines } };
  const open = { ...quiet, shareWriting: true };
  assert.doesNotMatch(workspacePrompt(quiet), /비밀/);
  assert.match(workspacePrompt(quiet), /"resolutionLines":\[\{"date":"2026-12-11"\}\]/);
  assert.match(workspacePrompt(open), /비밀 순간[^]*비밀 상황/);
  const line = new Map([['date', '2026-12-11'], ['line_action', '글']]), moment = new Map([['insight_moment', '글']]);
  assert.equal(unseenText('set_resolution_line', '', line, quiet, date), 'line');
  assert.equal(unseenText('set_resolution_line', '', line, open, date), null);
  assert.equal(unseenText('set_resolution_line', '', new Map([['line_action', '글']]), quiet, date), null);
  assert.equal(unseenText('update_insight', 'i', moment, quiet, date), 'insight');
  assert.equal(unseenText('update_insight', 'i', moment, open, date), null);
  assert.equal(unseenText('update_insight', 'i', new Map([['insight_meaning', '글']]), quiet, date), null);
  const edit = parseWorkspaceOperation('update_insight', 'i', new Map([['insight_moment', 'clear'], ['insight_meaning', '뜻']]), open, date);
  assert.ok(edit?.kind === 'update_insight');
  assert.deepEqual(edit.patch, { moment: '', meaning: '뜻' });
  // What is emptied is named whole, and it asks like a deletion.
  assert.match(edit.detail, /비밀 순간/);
  const action = (operation: typeof edit) => ({ kind: 'update_insight', operation }) as unknown as Parameters<typeof isDeleteAction>[0] & object;
  assert.ok(isDeleteAction(action(edit)));
  const kept = parseWorkspaceOperation('update_insight', 'i', new Map([['insight_meaning', '뜻']]), open, date);
  assert.ok(kept?.kind === 'update_insight' && !isDeleteAction(action(kept)));
  // A space around the ID is the same entry for the check and for the change.
  for (const id of [' i', 'i ', '\ti\n']) {
    const ask = [make('update_insight', id, { insight_moment: '글' })];
    assert.deepEqual([parse(ask, quiet).actions.length, parse(ask, open).actions.length], [0, 1], JSON.stringify(id));
  }
  // The words of such a request and its answer stay on this phone.
  type Actions = Parameters<typeof keptLocal>[1];
  const both = { request: true, reply: true }, off = { sharing: false };
  const kinds = (kind: string, operation?: object) => keptLocal(off, [{ kind, operation }] as unknown as Actions).request;
  assert.ok(keptLocal(off, [action(kept)]).reply && ['set_schedule_feedback', 'capture_insight', 'set_resolution_line', 'delete_resolution_line'].every(kind => kinds(kind)));
  assert.ok(!kinds('add_task') && !kinds('update_insight', { kind: 'update_insight', patch: { text: '글' } }));
  // With sharing on whatever came out of it: a question back, a line that was refused, or a plain task.
  for (const actions of [[], [{ kind: 'add_task' }]] as unknown as Actions[]) {
    assert.deepEqual([keptLocal({ sharing: true }, actions), keptLocal(off, actions)], [both, { request: false, reply: false }]);
  }
  assert.deepEqual([keptLocal({ ...off, attached: { area: '운동' } }, []), keptLocal({ ...off, attached: { area: '일기' } }, [])], [both, { request: false, reply: true }]);
  // A deletion names every field that goes, the whole text too.
  const long = { id: 'l', kind: 'insight' as const, text: '가'.repeat(100), createdAt: date, moment: '버스에서', meaning: '천천히', link: 'https://youtu.be/x' };
  const gone = parseWorkspaceOperation('delete_insight', 'l', new Map(), { ...quiet, insights: [long] }, date)!.detail;
  for (const part of [long.text, long.moment, long.meaning, long.link]) assert.ok(gone.includes(part), part);
  const broken = parseWorkspaceOperation('update_insight', 'l', new Map([['insight_text', '천천히 걷자']]), { ...quiet, insights: [{ ...long, text: '천천히\n걷자' }] }, date)!;
  assert.ok(broken.detail.startsWith('천천히 걷자 · ') && broken.detail.includes('"천천히\n걷자"'), 'a line break taken out is a change to see');
  assert.ok(parseWorkspaceOperation('update_insight', 'l', new Map([['insight_text', '새 글']]), { ...quiet, insights: [long] }, date)!.detail.includes(long.text));
});

test('screen snapshot represents the selected IDs and guides, excludes free text unless attached, and bounds attachments', () => {
  const regular = workspacePrompt(workspace);
  assert.match(regular, /settings\.tabBar/);
  assert.match(regular, /"taskIds":\["t"\]/);
  assert.match(regular, /"hiddenTabs":\["diary"\]/);
  assert.equal(regular.split('</screen_state>').length, 2);
  assert.doesNotMatch(regular, /개인 일기 원문|개인 실수 원문|createdAt|updatedAt|promptUsed/);
  const shared = workspacePrompt({ ...workspace, shareWriting: true, diaries: Array(10).fill(diary) });
  assert.equal(shared.split('개인 일기 원문').length - 1, 7);
  assert.match(shared, /개인 실수 원문/);
});

test('an attached 관찰일기 is sent once: the same days leave 일기 본문, and mistakes stay', () => {
  const map = parseDiaryMap(JSON.stringify({ [diary.date]: diary }));
  const attachment = { area: '관찰일기', date, record: diaryAttachment(map, '', 0) };
  const prompt = workspacePrompt({ ...workspace, shareWriting: true, attachment });
  assert.equal(prompt.split('개인 일기 원문').length - 1, 1);
  assert.match(prompt, /개인 실수 원문/);
  assert.match(prompt, /"truncated":false/);
  // The largest record still reaches the model whole.
  const full = parseDiaryMap(JSON.stringify(Object.fromEntries(Array.from({ length: 28 }, (_, i) =>
    ['2026-11-' + String(i + 1).padStart(2, '0'), { ...diary, content: '줄 "바꿈"\n'.repeat(120) }]))));
  assert.equal(attachmentExcerpt({ ...attachment, record: diaryAttachment(full, '', 0) }).truncated, false);
});

test('에일리 can open AI랑 읽기, which hands nothing over by itself', () => {
  const op = parse([make('open_screen', 'handoff')]).actions[0]?.operation;
  assert.ok(op?.kind === 'open_screen');
  assert.match(guideRoute(op.screen, date), /^\/diary\?section=thought&handoff=1&at=\d+$/);
  assert.equal(guideMatches(workspace.guide, 'AI랑 읽기')[0].id, 'handoff');
});

test('기록 guide destinations and source labels stay available with a hidden tab', () => {
  const { guide } = workspace;
  assert.equal(screenTitle('diary', guide), '기록');
  assert.equal(guideMatches(guide, '기록')[0].id, 'diary');
  assert.equal(guide.find(entry => entry.id === 'dayReview')?.location, '기록 → 관찰일기');
  assert.equal(guide.find(entry => entry.id === 'capture')?.location, '기록 → 깨달음');
  const search = guideMatches(guide, '모든 기록 검색')[0];
  assert.equal(search.location, '기록 → 모든 기록 검색');
  assert.equal(search.route, '/records-search');
  assert.deepEqual(guideMatches(guide, '노트함'), []);
  assert.ok(!guide.some(entry => entry.route === '/diary?section=box'));
  for (const { value, label } of SECTION_OPTIONS) {
    const entry = guideMatches(guide, label)[0];
    assert.equal(entry.id, value);
    assert.equal(entry.location, '기록 → ' + label);
    assert.equal(entry.route, '/diary?section=' + value);
    assert.ok(guide.find(item => item.id === 'diary')?.description.includes(label));
  }
});

test('skin origin never includes habit selection or private product text', () => {
  const origin = { screen: 'skin', view: 'private product', habitIds: ['selected habit'] };
  const prompt = workspacePrompt({ ...workspace, origin });
  assert.match(prompt, /"origin":\{"screen":"skin"\}/);
  assert.doesNotMatch(prompt, /private product|selected habit/);
});

test('growth route cannot expose names, commitment or writing through the assistant snapshot', () => {
  const origin = { screen: 'growth', view: '실제 이름', note: '숨긴 다짐', date, title: '개인 연습' };
  for (const shareWriting of [true, false]) {
    const prompt = workspacePrompt({ ...workspace, origin, shareWriting });
    assert.match(prompt, /"origin":\{"screen":"growth"\}/);
    assert.doesNotMatch(prompt, /실제 이름|숨긴 다짐|개인 연습/);
  }
  const guide = appGuide(DEFAULT_TAB_BAR, true, 320);
  assert.equal(guide.find(v => v.id === 'inbox')?.location, '아래 탭 → 더 보기');
  assert.equal(guide.find(v => v.id === 'growth')?.location, '아래 탭 5번째');
});

test('bucket allows opening without a date and shares only the screen ID', () => {
  const op = parse([make('open_screen', 'bucket')]).actions[0]?.operation;
  assert.ok(op?.kind === 'open_screen');
  assert.match(guideRoute(op.screen), /^\/diary\?section=bucket&at=\d+$/);
  assert.deepEqual(parse([make('open_screen', 'bucket', { date })]).actions, []);
  const origin = { screen: 'bucket', date: '2026-01-02', view: '소망 원문', wishes: [{ title: '비공개 제목' }] };
  for (const shareWriting of [false, true]) {
    const prompt = workspacePrompt({ ...workspace, origin, shareWriting });
    assert.match(prompt, /"origin":\{"screen":"bucket"\}/);
    assert.doesNotMatch(prompt, /소망 원문|비공개 제목|2026-01-02/);
  }
});

test('the assistant can open 우정잉 일기, but the source is only a screen ID even with writing attached', () => {
  const entry = guideMatches(workspace.guide, '우정잉 일기')[0];
  assert.equal(entry.id, 'rewrite');
  assert.ok(guideRoute(entry, date).startsWith('/diary?section=rewrite&date=' + date + '&at='));
  assert.equal(parse([make('open_screen', 'rewrite', { date })]).actions.length, 1);
  assert.equal(parse([make('open_screen', 'rewrite', { date: '2026-12-13' })]).actions.length, 0);
  const origin = { screen: 'rewrite', view: '검색 중인 문구', date: '2026-01-01', original: '가린 원문', rewrite: '새로 쓴 한 줄' };
  for (const shareWriting of [false, true]) {
    const prompt = workspacePrompt({ ...workspace, origin, shareWriting });
    assert.match(prompt, /"origin":\{"screen":"rewrite"\}/);
    assert.doesNotMatch(prompt, /가린 원문|새로 쓴 한 줄|검색 중인 문구|2026-01-01/);
  }
});

const rows = (...ids: string[]) => ids.map((id, at) => ({ id, name: '이름 ' + id, position: at, group: 'g' }));
const ordered: Workspace = { ...workspace, order: { reorder_tasks: rows('t', 'u'), reorder_lists: rows('p', 'q'), reorder_sections: rows('s1', 's2') },
  templates: [{ id: 'own', title: '짐 싸기', icon: 'check-square', items: ['여권'] }, { id: 'app', title: '회의', icon: 'users', items: ['안건'], builtin: true }] };

test('templates reach 에일리 with their items, only the owner’s own can be deleted, and a stray list value drops the action', () => {
  assert.match(workspacePrompt(ordered), /"title":"짐 싸기","items":\["여권"\],"itemCount":1/);
  assert.deepEqual(parse([make('delete_template', 'app')], ordered).actions, []);
  assert.deepEqual(parse([make('add_template', '', { title: '회의', subtask: '안건' })], ordered).actions, []);
  assert.deepEqual(parse([make('duplicate_task', 't', { subtask: '우유' })], ordered).actions, []);
  const [made] = parse([{ kind: 'add_template', target_id: '', params: [{ key: 'title', value: '장보기' }, { key: 'subtask', value: '우유' },
    { key: 'subtask', value: '빵' }, { key: 'add_tag', value: '외출' }] }], ordered).actions;
  assert.ok(made.operation?.kind === 'add_template');
  assert.deepEqual([made.operation.input.items, made.operation.input.tags], [['우유', '빵'], ['외출']]);
});

test('every workspace action produces an identified preview and none can auto-apply', () => {
  const reading = { ...workspace, attachment: readingAttachment(
    saveReading(new Map(), undefined, readingBook(1, 300, date)), 'paper-owner', date, '') };
  const plan = (id: string, name: string) => ({ id, name, start: 0, end: 0, blocks: [[['별 접기', [['', '7', 60, false]]]]] }) as NonNullable<Parameters<typeof saveEntry>[1]>;
  const twoPlans = saveEntry(saveEntry(book, plan('a', '하나')), plan('b', '둘'));
  const page = twoPlans.get(routinesKey)!.pending!;
  const gym = { ...workspace, attachment: workoutAttachment(twoPlans, 'paper-owner', date, 'UTC', 0,
    previousRoutines({ revision: 2, base: page }, { payload: { version: 1, revision: 1, previous: page } })) };
  const skin = { ...workspace, attachment: { area: '피부', date, ...skinAttachment(parseRoutine({ title: '솜별', week: Array(7).fill(['a', 'a']),
    routines: [{ id: 'a', title: '구름', blocks: [{ steps: [{ id: 's', text: '별비 폼' }] }] }] }, () => 'x'), 'paper-owner', {}) } };
  const focused = { ...workspace, focusRecords: [{ id: 'f', date, time: '09:00', minutes: 25, counted: true, started_at: nowIso, ended_at: nowIso }] };
  // 버킷리스트, 성장 and 피부 as attached. Each lets only what was shown be changed.
  const wishes = [{ id: 'w1', title: '바다 보기', done: false }, { id: 'w2', title: '별 보기', done: false }];
  const practice = { id: 'p1', kind: 'practice' as const, name: '기타', createdAt: 1, updatedAt: 1 };
  const log = { id: 'e1', kind: 'entry' as const, day: date, practiceId: 'p1', did: '코드', createdAt: 1, updatedAt: 1 };
  const pledge = { id: 'k1', kind: 'week' as const, week: '2026-12-07', practiceId: 'p1', text: '매일 십 분', createdAt: 1, updatedAt: 1 };
  const steps = (id: string) => ({ id, title: id, blocks: [{ steps: [{ id: 'step-' + id, text: '세안하기' }] }] });
  const routine = { title: '피부', routines: [steps('m')], week: Array.from({ length: 7 }, () => ['m', 'm'] as [string, string]) };
  const checks = { version: 1 as const, exercise: false, checked: [] };
  const mine: Workspace = { ...workspace, newId: () => 'new', commitments: {}, resolution: null };
  const bucket: Workspace = { ...mine, attachment: { area: '버킷리스트', date, record: wishes, writing: { wishes } } };
  const growth: Workspace = { ...mine, attachment: { area: '성장', date, record: { practices: [practice], day: [log], week: [pledge] },
    writing: { practices: [practice], sessions: [log], week: '2026-12-07', pledge } } };
  const lined: Workspace = { ...mine, resolution: { id: 'i', at: nowIso }, planningAssist: { ...planned.planningAssist!, resolutionLines: {
    '2026-12-01': { edits: [{ id: 'e', resolutionId: 'i', situation: '회의', action: '', kept: true, at: lineAt }] } } } };
  const breaks = { ...workspace, breakIdeas: [{ id: 'water', text: '물 한 잔' }], runLengths: [40] };
  const cases: Record<WorkspaceKind, [string, Record<string, string>?, Workspace?]> = {
    set_reading_goal: ['reading-plan', { reading_target: '3' }, reading],
    add_reading_book: ['reading-plan', { title: 'Paper Moon' }, reading],
    log_reading: ['reading-0', { date, reading_mode: 'through', reading_value: '13' }, reading],
    update_reading_book: ['reading-0', { reading_shelf: 'paused' }, reading],
    remove_reading_book: ['reading-0', {}, reading], delete_focus_record: ['f', {}, focused], delete_workout_record: ['log-0', {}, gym],
    edit_skin_routine: ['s', { skin_action: 'replace', skin_text: '새 폼' }, skin],
    edit_workout_routine: ['plan-0-0-0', { exercise_sets: '10x8' }, gym], delete_workout_routine: ['plan-0', {}, gym],
    add_workout_routine: ['', { title: '셋', exercise_lines: '별 접기 | x10 | 60' }, gym],
    reorder_workout_routines: ['', { ordered_ids: 'plan-1,plan-0' }, gym], restore_workout_routines: ['previous', {}, gym],
    complete_planning: [date, {}, planning],
    skip_planning: [date, { planning_role: 'evening' }, planned],
    bind_planning_habit: [freeId, { planning_role: 'morning' }, planned],
    set_schedule_feedback: [date, { diary_content: '아침에 집중이 잘 됐어요.' }, planned],
    save_planning_draft: [tomorrow, { day_kind: 'work', ordered_ids: 't' }, planned],
    accept_planning_draft: [date, {}, planned],
    undo_day_type_change: ['', {}, planned],
    set_workout_program: [date, { workout_action: 'readiness', overall: '7' }, { ...workspace,
      attachment: programAttachment({ workouts: book, programs: new Map() }, 'paper-owner', date, 'UTC', 0, 'monday') }],
    set_weekly_memo: [date, { diary_content: 'A' }, { ...workspace, attachment: { area: '주간 메모', date, record: null, revision: 0 } }],
    set_workout_memo: ['memo-0', { diary_content: '세 번째 별이 선명했다', date }, attached],
    set_workout_tip: ['tip-0', { diary_content: '종이 끝을 맞추기' }, attached],
    merge_day_type: ['work', { day_kind: 'rest' }], delete_day_type: ['x'],
    add_day_type: ['', { title: '휴가', day_icon: 'sun' }], update_day_type: ['x', { title: '휴가' }], restore_day_type: ['work', {}, hiddenWork],
    reorder_day_types: ['', { ordered_ids: 'y' }, twoTypes],
    open_screen: ['settings.tabBar'], open_task: ['t'], open_habit: ['h'], open_list: ['p'],
    open_filter: ['f'], add_filter: ['', { title: '기한 지난 일', quick_filters: 'overdue' }],
    update_filter: ['f', { title: '매일', pinned: 'false' }], delete_filter: ['f'], search_tasks: ['', { query: '업무' }],
    hide_tab: ['focus'], show_tab: ['diary'], reorder_tabs: ['', { ordered_ids: 'index,focus,diary,habits,upcoming,inbox,growth,workout' }],
    start_run_focus: ['', {}, startable], advance_run_focus: ['', {}, inRun], stop_run_focus: ['', {}, inRun],
    start_focus: ['t', { duration_minutes: '25', focus_mode: 'pomodoro' }],
    pause_focus: ['', {}, running], resume_focus: ['', {}, paused], finish_focus: ['', {}, running],
    duplicate_task: ['t'], reorder_tasks: ['', { ordered_ids: 'u,t' }, ordered], reorder_lists: ['', { ordered_ids: 'q,p' }, ordered],
    reorder_sections: ['', { ordered_ids: 's2,s1' }, ordered], delete_template: ['own', {}, ordered],
    add_template: ['', { title: '장보기', subtask: '우유' }, ordered],
    capture_insight: ['', { insight_text: '말', insight_moment: '버스에서' }, mine],
    set_resolution_line: ['', { line_action: '들었다' }, lined], delete_resolution_line: ['', { date: '2026-12-01' }, lined],
    choose_resolution: ['i', {}, mine], clear_resolution: ['', {}, { ...mine, resolution: { id: 'i', at: nowIso } }],
    set_week_commitment: ['', { commitment: '한 번 더 보기' }, mine], link_mistake_task: ['m', { linked_task: 't' }, mine],
    add_wish: ['', { title: '새 소망' }, mine], update_wish: ['w1', { wish_done: 'true' }, bucket],
    reorder_wishes: ['', { ordered_ids: 'w2,w1' }, bucket], delete_wish: ['w1', {}, bucket],
    add_practice: ['', { title: '그림' }, mine], update_practice: ['p1', { goal: '한 곡' }, growth],
    log_practice: ['p1', { did: '연주' }, growth], update_practice_log: ['e1', { next: '빠르게' }, growth], delete_practice_log: ['e1', {}, growth],
    set_practice_pledge: ['p1', { pledge_text: '이틀에 한 번' }, growth], delete_practice_pledge: ['k1', {}, growth],
    check_skin: ['step-m', { half: 'morning', checked: 'true' }, { ...mine, attachment: { area: '피부', date, record: { document: routine, checks }, writing: { skin: { document: routine, checks } } } }],
    add_break_idea: ['', { title: '창밖 보기' }, breaks], delete_break_idea: ['water', {}, breaks],
    add_run_length: ['', { duration_minutes: '90' }, breaks], remove_run_length: ['', { duration_minutes: '40' }, breaks],
    delete_diary: [date], update_insight: ['i', { insight_text: '잠 잘 자기', pinned: 'true' }], delete_insight: ['i'],
    add_mistake: ['', { mistake_text: '중복 예약' }], update_mistake: ['m', { reviewed: 'true', fix_plan: '일정 확인' }], delete_mistake: ['m'],
  };
  for (const kind of WORKSPACE_KINDS) {
    const [targetId, params, state] = cases[kind];
    const raw = make(kind, targetId, params);
    const result = parse([raw], state);
    assert.equal(result.actions.length, 1, kind);
    assert.equal(result.autoAdd, undefined);
    const action = result.actions[0];
    assert.equal(action.operation?.kind, kind);
    assert.ok(action.operation?.title);
    assert.equal(isDeleteAction(action), kind.startsWith('delete_') || kind === 'merge_day_type' || kind === 'remove_reading_book');
    if (isDeleteAction(action)) assert.ok(buildDeleteConfirmCopy([action], {}).message.includes(action.operation.title));
    assert.deepEqual(parse([raw], state, 'answer').actions, []);
    assert.equal(parse([make('add_task', '', { title: '운동' }), raw], state).autoAdd, undefined);
  }
});

test('planning completion needs the current pending day and never infers a date or accepts extra fields', () => {
  const complete = make('complete_planning', date);
  assert.deepEqual(parse([complete]).actions, []);
  for (const patch of [{ enabled: false }, { status: 'done' }, { status: 'skipped' }, { date: '2026-12-11' }] as const) {
    assert.deepEqual(parse([complete], { ...workspace, planning: { ...planning.planning!, ...patch } }).actions, []);
  }
  assert.deepEqual(parse([make('complete_planning'), make('complete_planning', '2026-12-11'),
    make('complete_planning', date, { title: 'x' })], planning).actions, []);
  const [action] = parse([complete, complete], planning).actions;
  assert.equal(parse([complete, complete], planning).actions.length, 1);
  assert.ok(action.operation?.detail.includes(date));
});

test('planning settings preview four typed keys and enforce the current logical window', () => {
  const setting = (setting_key: string, setting_value: string) => make('update_setting', '', { setting_key, setting_value });
  const cutoff = (n: number) => setting('planning_cutoff_minutes', String(n));
  const valid = [setting('planning_enabled', 'true'), setting('planning_quiet_until_done', 'false'),
    setting('planning_open_on_boot', 'true'), cutoff(960)];
  const result = parse([...valid, cutoff(720)], planning);
  assert.equal(result.autoAdd, undefined);
  assert.equal(result.actions.length, 4);
  assert.deepEqual(parse(valid).actions, []);
  assert.deepEqual(parse([setting('planning_enabled', 'maybe'), cutoff(240), cutoff(961), cutoff(720.5)], planning).actions, []);
});

test('workout edits require one visible attached slot, its local date, the owner and unchanged saved text', () => {
  const line = '조금 더 큰 별을 접었다';
  const cue = '모서리부터 천천히';
  const memo = make('set_workout_memo', 'memo-0', { diary_content: line, date });
  const tip = make('set_workout_tip', 'tip-0', { diary_content: cue });
  assert.deepEqual(parse([memo, tip]).actions, []);
  assert.deepEqual(parse([memo, tip], { ...workspace, attachment: {
    ...attached.attachment, record: { padding: '가'.repeat(16001), ...attached.attachment.record },
  } }).actions, []);
  assert.deepEqual(parse([
    make('set_workout_memo', 'memo-0', { date: '2026-12-11', diary_content: line }),
    make('set_workout_memo', 'memo-0', { date, diary_content: line.repeat(30) }),
    make('set_workout_memo', 'memo-0', { date, diary_content: line + '\n' + line }),
    make('set_workout_tip', 'tip-0', { date, diary_content: cue }),
    make('set_workout_tip', 'tip-1', { diary_content: cue }),
    make('set_workout_tip', 'tip-0', { diary_content: cue.repeat(70) }),
  ], attached).actions, []);
  const op = parse([memo], attached).actions[0].operation;
  const form = parse([tip], attached).actions[0].operation;
  assert.ok(op?.kind === 'set_workout_memo' && form?.kind === 'set_workout_tip');
  assert.match(op.title, /별 접기/);
  assert.equal(op.detail, line);
  assert.equal(form.detail, cue);
  assert.throws(() => applyWorkoutEdit(book, 'other', op));
  assert.throws(() => applyWorkoutEdit(saveTip(book, '별 접기', '다른 연습'), 'paper-owner', form));
  const saved = applyWorkoutEdit(applyWorkoutEdit(book, 'paper-owner', op), 'paper-owner', form);
  assert.throws(() => applyWorkoutEdit(saved, 'paper-owner', op));
  assert.equal(exerciseInfo(history(saved)[0].blocks[0][0][0]).memo, line);
  assert.equal(tipsOf(saved).get('별접기')?.[0].text, cue);
  const active = saveLive(saved, { ...openDraft(null, true, []), name: '공유하지 않는 구름' }, undefined);
  const attachment = workoutAttachment(active, 'paper-owner', date, 'America/New_York', 4);
  assert.equal(attachment.workout.slots[0].view.date, '2026-12-11');
  const prompt = workspacePrompt({ ...workspace, attachment });
  assert.match(prompt, new RegExp(line));
  assert.match(prompt, new RegExp(cue));
  assert.doesNotMatch(prompt, /공유하지 않는 구름|paper-owner/);
});

test('invalid destinations, IDs, date ranges, tab configs, timer states and record patches fail closed', () => {
  const rejected = [
    make('open_screen', 'https://example.org'), make('open_screen', '/sign-in'), make('open_screen', 'thought', { date: '2026-02-30' }),
    make('add_filter', '', { title: '불가능', quick_filters: 'today,unknown' }), make('delete_filter', 'other'), make('update_filter', 'f', { quick_filters: 'clear' }),
    make('open_list', 't'), make('open_task', 'i'), make('open_habit', 'missing'), make('hide_tab', 'index'),
    make('hide_tab', 'diary'), make('show_tab', 'focus'), make('reorder_tabs', '', { ordered_ids: 'focus,diary,habits,upcoming,focus' }),
    make('reorder_tabs', '', { ordered_ids: 'focus,diary' }), make('delete_diary', '2026-12-11'), make('delete_mistake', 'n'),
    make('update_mistake', 'm', { reviewed: 'maybe' }), make('update_insight', 'i', { pinned: 'xx' }),
    make('delete_insight', 'i', { title: 'unrelated' }), make('add_mistake', '', { mistake_text: 'x'.repeat(2001) }),
    make('start_focus', '', { duration_minutes: '480' }), make('start_focus', '', { focus_mode: 'unknown' }),
    make('start_focus', 'missing', { duration_minutes: '20' }), make('pause_focus'), make('finish_focus'), make('resume_focus'),
  ];
  assert.deepEqual(parse(rejected).actions, []);
  assert.deepEqual(parse([make('resume_focus'), make('start_focus', '', { duration_minutes: '15' })], running).actions, []);
  assert.equal(parse([make('open_screen', 'inbox'), make('open_screen', 'settings')]).actions.length, 1);
  assert.equal(parse([make('finish_focus'), make('pause_focus')], running).actions.length, 1);
});

test('a day review uses an explicit day, defaults to today, and excludes future records', () => {
  for (const when of [date, '2026-12-11']) {
    const op = parse([make('open_screen', 'dayReview', when === date ? {} : { date: when })]).actions[0]?.operation;
    assert.ok(op?.kind === 'open_screen');
    assert.equal(op.date, when);
    assert.ok(guideRoute(op.screen, op.date).startsWith('/diary?section=thought&review=1&date=' + when + '&at='));
  }
  assert.deepEqual(parse([make('open_screen', 'dayReview', { date: '2026-12-13' })]).actions, []);
  for (const id of ['overview', 'remaining', 'undated']) {
    assert.equal(parse([make('open_screen', id)]).actions[0]?.operation?.kind, 'open_screen');
  }
});

test('completion style allows only options from appearance settings and requires preview', () => {
  for (const value of ['ailey', 'spark', 'off', 'unknown']) {
    const result = parse([make('update_setting', '', { setting_key: 'completion_effect', setting_value: value })]);
    assert.equal(result.autoAdd, undefined);
    assert.equal(result.actions[0]?.settingValue, value === 'unknown' ? undefined : value);
  }
});

test('management directory includes unassigned defaults, hidden types and archived orphan IDs', () => {
  const w = { ...workspace, habits: [{ id: 'h', name: 'H', archived: true }],
    dayData: { calendar: { kinds: {}, week: {}, auto: [], custom: [] }, meta: { h: { days: 'old' } } } };
  const prompt = workspacePrompt(w);
  assert.match(prompt, /"id":"work","label":"출근하는 날"/);
  assert.match(prompt, /"id":"rest","label":"쉬는 날"/);
  assert.match(prompt, /"status":"archived","orphaned":\["old"\]/);
  assert.equal(parse([make('delete_day_type', 'work')], w).actions.length, 0);
  assert.equal(parse([make('merge_day_type', 'old', { day_kind: 'rest' })], w).actions.length, 0);
  const hidden = workspacePrompt({ ...w, dayData: { ...w.dayData, calendar: { ...w.dayData.calendar, hiddenBuiltins: ['rest'] } } });
  assert.match(hidden, /"hidden":\[\{"id":"rest"/);
});

test('memo changes need the exact attached week, complete text and a preview', () => {
  const attachment = { area: '주간 메모', date, record: { content: 'A' }, prior: { content: 'A' }, revision: 1 };
  const actions = [make('set_weekly_memo', date, { diary_content: 'B' })];
  assert.equal(parse(actions).actions.length, 0);
  assert.equal(parse(actions, { ...workspace, attachment: { ...attachment, date: '2026-12-05' } }).actions.length, 0);
  assert.equal(parse(actions, { ...workspace, attachment: { ...attachment, record: 'x'.repeat(16001) } }).actions.length, 0);
  const result = parse(actions, { ...workspace, attachment });
  assert.equal(result.autoAdd, undefined);
  const op = result.actions[0]?.operation;
  assert.ok(op?.kind === 'set_weekly_memo');
  assert.deepEqual(op.value, { content: 'B', otherTexts: ['A'] });
});

test('shipped deletes still reach confirmation in a workspace with completed tasks', () => {
  const actions = [make('delete_list', 'p'), make('delete_section', 's'), make('delete_tag', 'g'),
    make('delete_habit', 'h'), make('delete_task', 'done'), make('delete_task', 't')];
  const result = parseCommandReply({ intent: 'apply', reply: 'A', actions }, {
    listNames: ['A'], projectIds: ['p'], sectionIds: ['s'], tagIds: ['g'], taskIds: ['t'],
    completedTaskIds: ['done'], habitIds: ['h'], today, workspace,
  })!;
  assert.deepEqual(result.actions.map(action => action.kind), actions.map(action => action.kind));
  assert.ok(result.actions.every(isDeleteAction));
  assert.equal(result.autoAdd, undefined);
  const copy = buildDeleteConfirmCopy(result.actions, { completedTask: id => id === 'done' });
  assert.match(copy.items![4], /완료 기록 삭제는 되돌릴 수 없어요./);
  assert.doesNotMatch(copy.items![5], /되돌릴 수 없어요./);
  assert.match(copy.items![3], /습관 기록.*하위 목록과 그 안의 체크 기록은 앱에 따로 남아요/);
  assert.equal(copy.confirmLabel, '6개 삭제');
});

test('a task without explicit timer params uses its launch settings after preview', () => {
  const w = { ...workspace, tasks: [{ ...workspace.tasks[0], duration_minutes: 17 }] };
  const result = parse([make('start_focus', 't')], w);
  assert.equal(result.autoAdd, undefined);
  const op = result.actions[0].operation;
  assert.ok(op?.kind === 'start_focus');
  assert.deepEqual(op.target, { kind: 'task', id: 't' });
  assert.equal(op.mode, 'timer');
  assert.equal(op.minutes, 17);
  // A task's own 뽀모도로 is what the card names, and it goes along so a plan changed meanwhile is refused.
  const pomodoro = { focus: 50, rest: 10, rounds: 2 };
  const planned = parse([make('start_focus', 't')], { ...workspace, tasks: [{ ...workspace.tasks[0], duration_minutes: 30, pomodoro }] }).actions[0]?.operation;
  assert.ok(planned?.kind === 'start_focus');
  assert.deepEqual([planned.mode, planned.minutes, planned.plan, planned.detail], [undefined, null, pomodoro, '50분 집중 · 10분 휴식 · 2세트']);
  assert.equal(planChanged(planned, pomodoro), false);
  assert.equal(planChanged(planned, { ...pomodoro, rounds: 3 }), true);
  assert.equal(planChanged(planned, undefined), true);
  // A mode the owner asked for is not the plan's business.
  const watch = parse([make('start_focus', 't', { focus_mode: 'stopwatch' })], { ...workspace, tasks: [{ ...workspace.tasks[0], pomodoro }] }).actions[0]?.operation;
  assert.ok(watch?.kind === 'start_focus' && watch.mode === 'stopwatch');
  assert.equal(planChanged(watch, pomodoro), false);
  assert.equal(parse([make('start_focus', 'h')]).actions.length, 0);
});

test('run drafts require the correct state, a single timer command and resolved planning', () => {
  const start = make('start_run_focus');
  const next = make('advance_run_focus');
  const stop = make('stop_run_focus');
  assert.equal(parse([start], { ...startable, planning: planning.planning }).actions.length, 0);
  assert.equal(parse([next, stop], startable).actions.length, 0);
  assert.equal(parse([start, make('advance_run_focus', 't'), make('stop_run_focus', '', { title: 'x' })], inRun).actions.length, 0);
  const draft = parse([next, make('finish_focus'), stop], inRun);
  assert.equal(draft.actions.length, 1);
  assert.equal(draft.actions[0].operation?.title, 'B');
  assert.equal(draft.autoAdd, undefined);
  assert.doesNotMatch(workspacePrompt(inRun), /snapshot/);
});

test('focus and goal changes still participate in mixed proposals with manual approval', () => {
  for (const [kind, state] of [['start_focus', workspace], ['pause_focus', running], ['resume_focus', paused],
    ['finish_focus', running]] as const) {
    const timer = kind === 'start_focus' ? make(kind, 't', { duration_minutes: '25', focus_mode: 'pomodoro' }) : make(kind);
    const result = parse([timer, make('update_habit', 'h', { habit_target: '3' }), make('delete_task', 't')], state);
    assert.deepEqual(result.actions.map(a => a.kind), [kind, 'update_habit', 'delete_task']);
    assert.equal(result.autoAdd, undefined);
    const copy = buildDeleteConfirmCopy(result.actions, {});
    assert.equal(copy.confirmLabel, '삭제하고 적용');
    assert.match(copy.message, /다른 변경도 실행 취소/);
  }
});

test('large directories retain every active type and exact totals with bounded samples', () => {
  const habits = Array.from({ length: 3000 }, (_, i) => ({ id: String(i), name: 'H', archived: true }));
  const data = { ...workspace.dayData!, meta: Object.fromEntries(habits.map(h => [h.id, { days: ['work', 'old'] }])) };
  const read = createDirectoryReader();
  const first = read(data, habits);
  assert.equal(read({ ...data }, habits), first);
  assert.notEqual(read({ ...data, meta: {} }, habits), first);
  assert.deepEqual(first.active.map(t => t.id), ['work', 'rest', 'x']);
  assert.equal(first.active[0].assignedCount, 3000);
  assert.equal(first.totals.orphaned, 3000);
  assert.equal(first.truncated, true);
  assert.ok(JSON.stringify(first).length <= 16000);
  const excerpt = attachmentExcerpt({ area: 'A', date, record: { text: 'A'.repeat(20000),
    get later() { throw new Error('Past the budget'); } } });
  assert.equal(excerpt.excerpt.length, 16000);
  assert.equal(excerpt.truncated, true);
});

test('E: planning roles finish through the bound habit, and evening never settles the morning', () => {
  const [morning] = parse([make('complete_planning', date)], planned).actions;
  assert.deepEqual([morning.operation?.kind, (morning.operation as { role: string }).role, (morning.operation as { habitId: string }).habitId],
    ['complete_planning', 'morning', morningId]);
  const [evening] = parse([make('complete_planning', date, { planning_role: 'evening' })], planned).actions;
  assert.deepEqual([(evening.operation as { role: string }).role, (evening.operation as { habitId: string }).habitId], ['evening', eveningId]);
  // Unknown history, a finished role, a wrong role name or day: nothing is offered.
  const unknown = { ...planned, planningAssist: assist({ history: () => undefined }) };
  assert.deepEqual(parse([make('complete_planning', date)], unknown).actions, []);
  assert.deepEqual(parse([make('skip_planning', date, { planning_role: 'evening' })], unknown).actions, []);
  const done = { ...planned, planningAssist: assist({ history: id => [{ log_date: date, status: 'completed', count: 1, habit_id: id } as never] }) };
  assert.deepEqual(parse([make('complete_planning', date, { planning_role: 'evening' })], done).actions, []);
  assert.deepEqual(parse([make('complete_planning', date, { planning_role: 'noon' })], planned).actions, []);
  assert.deepEqual(parse([make('skip_planning', tomorrow)], planned).actions, []);
  // One planning transition per request.
  assert.equal(parse([make('complete_planning', date), make('skip_planning', date, { planning_role: 'evening' })], planned).actions.length, 1);
  // An archived morning habit falls back to the planning day alone.
  const archived = { ...planned, planningAssist: assist({ habits: [habitRow(morningId, '아침 정리', { archived_at: nowIso }), habitRow(eveningId, '저녁 정리')] }) };
  assert.equal((parse([make('complete_planning', date)], archived).actions[0].operation as { habitId: null }).habitId, null);
});

test('E: binding needs an explicit compatible habit, one role at a time, and clearing keeps the habit', () => {
  const bind = (id: string, params: Record<string, string>, w: Workspace = planned) => parse([make('bind_planning_habit', id, params)], w).actions;
  const [ok] = bind(freeId, { planning_role: 'morning' });
  assert.deepEqual([(ok.operation as { expected: string }).expected, ok.operation?.title], [morningId, '물']);
  assert.deepEqual(bind(eveningId, { planning_role: 'morning' }), [], 'one habit cannot hold both roles');
  assert.deepEqual(bind('dddddddd-dddd-4ddd-8ddd-dddddddddddd', { planning_role: 'evening' }), [], 'weekly habits never bind');
  assert.deepEqual(bind(morningId, { planning_role: 'morning' }), [], 'already bound');
  assert.deepEqual(bind(freeId, {}), []);
  assert.deepEqual(bind('물', { planning_role: 'morning' }), [], 'never matched by title');
  const [clear] = bind('', { planning_role: 'evening', clear_binding: 'true' });
  assert.equal((clear.operation as { habitId: null }).habitId, null);
  assert.deepEqual(bind('', { planning_role: 'evening', clear_binding: 'false' }), []);
  assert.deepEqual(bind(freeId, { planning_role: 'morning' }, { ...planned, planningAssist: assist({ bindings: undefined }) }), [], 'loading');
  assert.equal(parse([make('bind_planning_habit', freeId, { planning_role: 'morning' }),
    make('bind_planning_habit', '', { planning_role: 'morning', clear_binding: 'true' })], planned).actions.length, 1);
});

test('E: a draft is saved only for tomorrow from its due tasks, and acceptance needs no choice', () => {
  const save = (id: string, params: Record<string, string>, w: Workspace = planned) => parse([make('save_planning_draft', id, params)], w).actions;
  const [ok] = save(tomorrow, { day_kind: 'work', ordered_ids: 't' });
  assert.deepEqual([(ok.operation as { dayKind: string }).dayKind, (ok.operation as { mitIds: string[] }).mitIds], ['work', ['t']]);
  assert.equal((save(tomorrow, { day_kind: 'default', ordered_ids: 'none' })[0].operation as { dayKind: null }).dayKind, null);
  assert.deepEqual(save(date, { day_kind: 'work', ordered_ids: 't' }), []);
  assert.deepEqual(save(tomorrow, { day_kind: 'gone', ordered_ids: 't' }), []);
  assert.deepEqual(save(tomorrow, { day_kind: 'work', ordered_ids: 'x' }), []);
  assert.deepEqual(save(tomorrow, { day_kind: 'work', ordered_ids: 't,t' }), []);
  assert.deepEqual(save(tomorrow, { day_kind: 'work' }), []);
  const same = { ...planned, planningAssist: assist({ draft: { ...planned.planningAssist!.draft!, current: { dayKind: 'work', mitIds: ['t'], writeId: 'w' } } }) };
  assert.deepEqual(save(tomorrow, { day_kind: 'work', ordered_ids: 't' }, same), [], 'nothing to change');
  assert.equal((save(tomorrow, { day_kind: 'default', ordered_ids: 't' }, same)[0].operation as { expectedWriteId: string }).expectedWriteId, 'w');

  const accept = (w: Workspace) => parse([make('accept_planning_draft', date)], w).actions;
  assert.equal(accept(planned).length, 1);
  for (const patch of [{ settled: true }, { settled: undefined }, { review: { ...review, focus: { before: ['x'], conflict: true } } },
    { review: { ...review, kind: { ...review.kind, state: 'missing' as const, draft: 'gone' } } },
    { review: { ...review, kind: { ...review.kind, state: 'conflict' as const, draft: 'work', manual: 'rest' } } }]) {
    assert.deepEqual(accept({ ...planned, planningAssist: assist({ accept: { writeId: 'draft-w', review, settled: false, ...patch } }) }), []);
  }
  assert.equal(parse([make('accept_planning_draft', date), make('add_task', '', { title: '운동' })], planned).actions.length, 1,
    'acceptance is submitted alone');
});

test('E: day-type undo previews the exact latest change and runs alone', () => {
  const [undo] = parse([make('undo_day_type_change')], planned).actions;
  assert.match(undo.operation?.detail ?? '', /X → 출근/);
  assert.deepEqual(parse([make('undo_day_type_change')], { ...planned, dayUndo: { available: false, reason: 'No previous day types.' } }).actions, []);
  assert.deepEqual(parse([make('undo_day_type_change', 'x')], planned).actions, []);
  assert.deepEqual(parse([make('undo_day_type_change'), make('delete_day_type', 'x')], planned).actions.map(a => a.kind), ['delete_day_type']);
  const prompt = workspacePrompt(planned);
  assert.match(prompt, /"dayTypeUndo":\{"available":true/);
  assert.match(prompt, /"planningRoles"/);
  assert.doesNotMatch(prompt, /draft-w/, 'write ids stay on the phone');
});

test('meditation approval keeps private state out of the prompt and rejects mismatched targets, files and batches', () => {
  const meditation = { settings: meditationDefaults, key: 'private-session-key', local: true, available: true, eligible: false };
  const w = { ...workspace, meditation, tasks: [{ id: morningId, name: 'A' }] };
  const start = make('start_focus', '', { focus_mode: 'meditation' });
  const draft = parse([start], w).actions[0]?.operation;
  assert.ok(draft && 'meditation' in draft && draft.minutes === 10);
  assert.doesNotMatch(workspacePrompt(w), /private-session-key/);
  assert.equal(parse([make('start_focus', morningId, { focus_mode: 'meditation' })], w).actions.length, 0);
  const change = (setting_key: string, setting_value: string, id = '') => make('update_setting', id, { setting_key, setting_value });
  const bind = change('meditation_completion_target', 'task', morningId);
  assert.equal(parse([bind], w).actions.length, 1);
  assert.equal(parse([bind, start], w).actions.length, 0);
  assert.equal(parse([change('theme_mode', 'dark'), start], w).actions.length, 0);
  const fade = change('meditation_fade_after_minutes', '0');
  assert.ok(JSON.stringify(parse([fade], w).actions).includes('"fadeAfterMinutes":0'));
  assert.equal(parse([change('meditation_fade_after_minutes', '181')], w).actions.length, 0);
  assert.equal(parse([change('meditation_sound', 'content://test')], w).actions.length, 0);
  assert.equal(parse([change('meditation_completion_target', 'habit', morningId)], w).actions.length, 0);
  assert.equal(parse([change('meditation_sound_volume', '0.25')], w).actions.length, 1);
  const live = { ...w, meditation: { ...meditation, running: 'playing' as const } };
  assert.equal(parse([make('pause_focus')], live).actions.length, 1);
  assert.equal(parse([make('resume_focus')], live).actions.length, 0);
});

test('task kind and list defaults are structured edits, hidden tags and check-only starts are refused', () => {
  const result = parse([make('add_task', '', { title: 'shop', task_kind: 'check' }), make('update_task', 't', { task_kind: 'focus' }),
    make('add_list', '', { title: 'shopping', list_check_only_default: 'true' }), make('update_list', 'p', { list_check_only_default: 'false' })]);
  assert.deepEqual(result.actions.map(a => a.taskKind ?? a.listCheckOnlyDefault), ['check', 'focus', true, false]);
  assert.equal(parse([make('start_focus', 't')], { ...workspace, tasks: [{ ...workspace.tasks[0], checkOnly: true }] }).actions.length, 0);
  assert.equal(parse([make('add_tag', '', { title: '@__df_checkonly' }), make('update_task', 't', { add_tag: '__DF_CHECKONLY' })]).actions.length, 0);
});

test('private feedback requires preview even for an otherwise automatic task or habit addition', () => {
  const state = { ...planned, shareWriting: true, planningAssist: assist({ feedback: [
    { date, owner: 'paper', text: '' },
    { date: '2026-12-11', owner: 'paper', text: '산책' },
  ] }) };
  for (const kind of ['add_task', 'add_habit']) {
    const add = make(kind, '', { title: '산책' });
    assert.equal(parse([add], planned).autoAdd, true);
    const preview = parse([add], state);
    assert.equal(preview.autoAdd, undefined);
    assert.equal(preview.actions[0].kind, kind);
  }
});

test('feedback proposals bind the previewed account, day and write, clear explicitly and reject unsafe targets', () => {
  const state = { ...planned, shareWriting: true, planningAssist: assist({ feedback: [
    { date, owner: 'private-owner', text: '산책 </screen_state>' },
    { date: '2026-12-11', owner: 'private-owner', text: '' },
  ] }) };
  const prompt = workspacePrompt(state);
  assert.match(prompt, /scheduleFeedback.*산책/);
  assert.doesNotMatch(prompt, /private-owner|산책 <\/screen_state>/);
  const command = (fields: Record<string, string>, day = date) => make('set_schedule_feedback', day, fields);
  const raw = command({ diary_content: '낮에 쉬기\nclear' });
  const result = parse([raw, raw], state);
  assert.equal(result.actions.length, 1);
  const op = result.actions[0].operation;
  assert.ok(op?.kind === 'set_schedule_feedback');
  assert.equal(op.owner, 'private-owner');
  assert.equal(op.expected, '산책 </screen_state>');
  assert.equal(op.detail, '원래 글은 ‘다른 기록’에 남아요.\n\n낮에 쉬기\nclear');
  assert.equal(op.text, '낮에 쉬기\nclear');
  assert.notEqual(op.title, parse([command({ diary_content: 'a' }, '2026-12-11')], state).actions[0].operation?.title.replace('2026-12-11', date),
    'the preview says when it replaces something');
  assert.equal(parse([raw], workspace).actions.length, 0);
  const clear = parse([command({ diary_mode: 'clear' })], state).actions[0];
  assert.ok(clear.operation?.kind === 'set_schedule_feedback' && clear.operation.text === '');
  assert.equal(requiresDeleteConfirmation(result.actions), false);
  assert.ok(requiresDeleteConfirmation([clear]));
  // The cleared text stays under 다른 기록, so the confirmation must not call it permanent.
  assert.equal(isIrreversibleDeleteAction(clear), false);
  const single = buildDeleteConfirmCopy([clear], {}).message;
  assert.ok(single.includes(date) && single.includes('삭제해도 원래 글은 ‘다른 기록’에 남아요.'));
  assert.doesNotMatch(single, /되돌릴 수 없어요/);
  const mixed = buildDeleteConfirmCopy([clear, { ...clear, kind: 'delete_task', operation: undefined }, ...result.actions], {});
  assert.ok(mixed.items?.some(item => item.includes(date) && !item.includes('되돌릴 수 없어요.')));
  assert.match(mixed.message, /그 외 변경 1건/);
  for (const action of [command({ diary_content: 'a' }, tomorrow), command({ diary_mode: 'clear', diary_content: 'a' }),
    command({ diary_content: '가'.repeat(2001) }), command({ diary_content: 'a', date }), command({ diary_content: '\u0000' })]) {
    assert.equal(parse([action], state).actions.length, 0);
  }
});

test('outgoing Ask and Plan prompts require fresh writing consent, including planning follow-ups', () => {
  const now = nowContext(Temporal.Instant.from(nowIso), 'UTC', 0);
  const feedback = [date, '2026-12-11', '2026-12-01'].map(day =>
    ({ date: day, owner: 'paper', text: 'private-' + day }));
  const history = [{ role: 'user' as const, text: '내일 계획' },
    { role: 'assistant' as const, text: 'private-echo', localOnly: true }];
  const ask = (text: string, shareWriting: boolean) => {
    const w = { ...planned, shareWriting, planningAssist: assist({
      feedback: needsScheduleFeedback(text, history) ? feedback : undefined,
    }) };
    const { prefix, dynamic } = commandUserParts(text, now, {
      tasks: [], habits: [], listNames: [], history, shareWriting, workspace: workspacePrompt(w),
    });
    assert.doesNotMatch(prefix + dynamic, /private-echo/);
    return prefix + dynamic;
  };
  for (const share of [false, true]) {
    // Even right after a planning turn: a word like 피드백, 초안 or 리뷰 alone is not about her schedule.
    for (const request of ['Please review this plant care guide', 'plant care', '코드 리뷰', '오늘 일기를 편지 초안으로 바꿔 줘',
      '코드에 피드백 줘', '피드백', '이 메일 저장해 줘', '습관 지워 줘']) {
      assert.doesNotMatch(ask(request, share), /private-|scheduleFeedback/);
    }
    for (const request of ['내일 계획', '응 그대로 저장해 줘', '오늘 스케줄 피드백 적어 줘', '어제 피드백 지워 줘', '내일 하루 짜 줘']) {
      const prompt = ask(request, share);
      for (const day of feedback) assert.equal(prompt.includes(day.text), share);
    }
    const plan = planUser(now, { start: 600, end: 900 }, [], undefined, { shareWriting: share, feedback: feedback.slice(0, 2) });
    assert.equal(plan.includes(feedback[0].text), share);
    assert.equal(plan.includes(feedback[1].text), share);
  }
  assert.doesNotMatch(ask('응 그대로 저장해 줘', false), /private-|scheduleFeedback/);
});

test('nothing of a turn that stayed on this phone is anywhere in a later request', async () => {
  const secret = '마음일기', words = '내일 계획에 ' + secret + ' 앱', kept = [{ localOnly: true as const }];
  const private_ = [
    { role: 'user' as const, text: words, localOnly: true }, { role: 'assistant' as const, text: words, localOnly: true },
    { ...outcomeMessage(kept, '적용 전 제안\n' + words), status: 'pending' }, outcomeMessage(kept, words, 'applied'), outcomeMessage(kept, words, 'undone'),
    // An undo that was skipped, and the steps of a habit that were read out.
    outcomeMessage(kept, words), { role: 'assistant' as const, text: words + ' 단계', localOnly: true },
  ];
  // More apps than fit: this one is only sent when something ranks it first.
  const apps = [...Array.from({ length: 90 }, (_, i) => ({ package: 'com.a' + i, label: '도구' + i })), { package: 'com.mind', label: secret }];
  const sent = (text: string, messages: Parameters<typeof fromChat>[1]) => {
    const chat = fromChat(text, messages);
    const { prefix, dynamic } = commandUserParts(text, nowContext(Temporal.Instant.from(nowIso), 'UTC', 0), {
      tasks: [], habits: [], listNames: [], history: chat.history, shareWriting: false,
      ...(chat.wantsApps && { installedApps: appsForPrompt(apps, chat.named, new Set(), 80) }),
      workspace: workspacePrompt({ ...planned, allInsights: [{ id: 'old', kind: 'resolve', text: secret, createdAt: date }], shareWriting: false, planningAssist: assist({
        feedback: chat.wantsFeedback ? [{ date, owner: 'paper', text: secret }] : undefined }) }),
    });
    return prefix + dynamic;
  };
  for (const text of ['응', '장 보기 추가', '설정 앱 열어 줘']) {
    for (const turn of [...private_.map(one => [one]), private_]) {
      const all = [{ role: 'user' as const, text: '안녕', localOnly: false }, ...turn, { role: 'assistant' as const, text: '네', localOnly: false }];
      assert.ok(!sent(text, all).includes(secret), text);
      assert.equal(sent(text, all), sent(text, [all[0], all.at(-1)!]), 'as if it had never been said');
    }
  }
  assert.ok(sent('응', [{ role: 'user', text: words }]).includes(secret), 'the fixture would show it');
  // The screen has no other way to the messages.
  const { readFileSync } = await import('node:fs');
  const ask = readFileSync(new URL('../../app/assistant/ask.tsx', import.meta.url), 'utf8');
  assert.deepEqual(ask.match(/targetRoom\.messages/g), ['targetRoom.messages']);
  assert.ok(ask.includes('fromChat(text, targetRoom.messages)'));
});

test('a conversation of 3.12.0 is judged as it is read: what may come from private words stays here, all of it stays on screen', () => {
  const secret = '마음일기', task = '할 일 추가: ' + secret + ' 앱';
  const read = (...messages: object[]) => parseAskChatState(JSON.stringify({ version: 2, activeRoomId: 'r', autoResetDays: 0,
    rooms: [{ id: 'r', title: '대화', createdAt: 1, updatedAt: 9, messages: messages.map((message, at) => ({ id: 'm' + at, at: at + 1, ...message })) }] })).rooms[0].messages;
  const open = [{ role: 'user', text: '안녕' }, { role: 'assistant', text: '네' }];
  // Asked with 일기·돌아보기 on, put in, undone and one undo passed over: only the reply was marked then.
  const old = [{ role: 'user', text: secret + ' 찾아 줘' }, { role: 'assistant', text: '적용 전 제안\n' + task, status: 'pending', localOnly: true },
    { role: 'assistant', text: '적용했어요.\n' + task, status: 'applied' }, { role: 'assistant', text: '실행을 취소했어요.\n' + task, status: 'undone' },
    { role: 'assistant', text: '그사이에 아래 항목이 모두 바뀌어서 그대로 두었어요.\n' + task }];
  const messages = read(...open, ...old), chat = fromChat('장 보기 추가', messages);
  assert.equal(messages.length, 7);
  assert.deepEqual(chat.history.map(turn => turn.text), ['안녕', '네']);
  assert.ok(!chat.wantsApps && !chat.named.includes(secret));
  // Applied without a proposal: its turn has the reply and the outcome in one.
  assert.deepEqual(fromChat('응', read({ role: 'user', text: '우유' }, { role: 'assistant', text: '네\n\n적용했어요.\n우유', status: 'applied' })).history.map(turn => turn.text), ['우유']);
  // The first ones were cut off: nobody can tell what this one came from.
  assert.deepEqual(fromChat('응', read(old[4], ...open)).history.map(turn => turn.text), ['안녕', '네']);
  // By now each turn says it, and a restart keeps that.
  const now = read(...open, { role: 'user', text: '우유', localOnly: false }, { role: 'assistant', text: '비밀', localOnly: true }, { role: 'assistant', text: '적용했어요.\n우유', status: 'applied', localOnly: false });
  assert.deepEqual(fromChat('응', now).history.map(turn => turn.text), ['안녕', '네', '우유', '적용했어요.\n우유']);
});

test('a long schedule feedback is cut in what the model reads, never in what the write is checked against', () => {
  const text = '산책'.repeat(3000);
  const state = { ...planned, shareWriting: true, planningAssist: assist({ feedback: [{ date, owner: 'paper', text }] }) };
  assert.ok(!workspacePrompt(state).includes('산책'.repeat(1001)));
  const now = nowContext(Temporal.Instant.from(nowIso), 'UTC', 0);
  assert.ok(!planUser(now, { start: 600, end: 900 }, [], undefined, { shareWriting: true, feedback: [{ date, text }] }).includes('산책'.repeat(1001)));
  const op = parse([make('set_schedule_feedback', date, { diary_content: '요약' })], state).actions[0].operation;
  assert.ok(op?.kind === 'set_schedule_feedback' && op.expected === text);
});

test('schedule feedback preview and replacement preserve raw indentation and final whitespace', () => {
  const command = (diary_content: string) => make('set_schedule_feedback', date, { diary_content });
  const text = '  text\n ';
  const op = parse([command(text)], planned).actions[0].operation;
  assert.ok(op?.kind === 'set_schedule_feedback');
  assert.equal(op.detail, text);
  assert.equal(op.text, text);
  assert.equal(parse([command('  \n')], planned).actions.length, 0);
  assert.equal(parse([command(' '.repeat(2000) + 'a')], planned).actions.length, 0);
});
