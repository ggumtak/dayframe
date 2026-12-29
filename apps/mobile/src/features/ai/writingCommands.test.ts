import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { MistakeEntry } from '../diary/model.ts';
import type { Commitment, Entry, Practice } from '../growth/model.ts';
import { isDeleteAction, isIrreversibleDeleteAction } from './commandMeta.ts';
import { isWritingKind, parseWritingOperation, type WritingContext, type WritingTargets } from './writingCommands.ts';

// Invented text only.
const today = '2026-12-23', at = '2026-12-20T00:00:00.000Z';
const practice = (id: string, name: string, more: object = {}): Practice => ({ id, kind: 'practice', name, createdAt: 1, updatedAt: 1, ...more });
const entry = (id: string, more: object): Entry => ({ id, kind: 'entry', day: today, practiceId: 'p', createdAt: 1, updatedAt: 1, ...more });
const pledge: Commitment = { id: 'k', kind: 'week', week: '2026-12-21', practiceId: 'p', text: '매일 십 분', createdAt: 1, updatedAt: 1 };
const wishes = [{ id: 'w1', title: '바다 보기', done: false, alternatives: ['동해 보기'] }, { id: 'w2', title: '기타 배우기', done: false }];
const growth: WritingTargets = { wishes, week: '2026-12-21', versions: id => id === 'e' ? [entry('e', { did: '하나' }), entry('e', { did: '둘' })] : [],
  practices: [practice('p', '기타', { unit: '곡', link: { kind: 'habit', id: 'h1', since: 1 } }), practice('q', '그림', { state: 'paused' })],
  sessions: [entry('e', { did: '코드 연습', seconds: 600 }), entry('f:x', { seconds: 600, focusId: 'x' }), entry('f:y', { pending: true, focusId: 'y' })] };
const skin: WritingTargets = { skin: { checks: { version: 1, exercise: false, checked: ['1:pm'] }, document: { title: '피부',
  routines: [{ id: 'm', title: '아침', blocks: [{ steps: [{ id: 'am', text: '세안하기' }] }] }, { id: 'n', title: '저녁', blocks: [{ steps: [{ id: 'pm', text: '크림 바르기' }] }] }],
  week: Array.from({ length: 7 }, () => ['m', 'n'] as [string, string]) } } };
const base: WritingContext = {
  insights: [{ id: 'i', kind: 'insight', text: '깨달음', createdAt: at }, { id: 'r', kind: 'resolve', text: '일찍 자기', createdAt: at }, { id: 's', kind: 'resolve', text: '천천히 먹기', createdAt: at }],
  resolution: { id: 'r', at }, commitments: { '2026-12-26': '한 번 더 보기' },
  mistakes: [{ id: 'm1', date: today, rawText: '우산을 두고 옴', taskId: 't1' } as MistakeEntry, { id: 'm2', date: today, rawText: '늦잠' } as MistakeEntry],
  tasks: [{ id: 't1', name: '우산 찾기' }, { id: 't2', name: '알람 맞추기' }], habits: [{ id: 'h1', name: '스트레칭' }, { id: 'h2', name: '독서' }, { id: 'h3', name: '옛 습관', archived: true }],
  newId: () => 'new', shown: () => true, allInsights: [{ id: 'r', kind: 'resolve', text: '일찍 자기', createdAt: at }, { id: 's', kind: 'resolve', text: '천천히 먹기', createdAt: at }],
};
const run = (kind: string, id: string, fields: Record<string, unknown> = {}, writing?: WritingTargets, more: Partial<WritingContext> = {}) => {
  assert.ok(isWritingKind(kind));
  return parseWritingOperation(kind, id, new Map(Object.entries(fields)), { ...base, attachment: writing && { date: today, writing }, ...more }, today);
};
const bucket: WritingTargets = { wishes };

test('하루의 다짐: only another written 다짐, and the card names the one it takes over from', () => {
  const chosen = run('choose_resolution', 's');
  assert.deepEqual(chosen, { kind: 'choose_resolution', id: 's', expected: base.resolution, title: '천천히 먹기', detail: '현재 "일찍 자기"' });
  assert.equal(run('clear_resolution', '')?.title, '일찍 자기');
  for (const id of ['i', 'r', 'gone', '']) assert.equal(run('choose_resolution', id), null, id);
  assert.equal(run('clear_resolution', '', {}, undefined, { resolution: null }), null);
  assert.equal(run('choose_resolution', 's', {}, undefined, { resolution: undefined }), null);
});

test('깨달음 적기: keeps where it was met and what it means, and needs the words', () => {
  const add = run('capture_insight', '', { insight_text: '천천히 가도 된다', insight_moment: '버스에서', insight_kind: 'commitment' });
  assert.ok(add?.kind === 'capture_insight');
  assert.deepEqual({ ...add.item, createdAt: '' }, { id: 'new', kind: 'resolve', text: '천천히 가도 된다', createdAt: '', moment: '버스에서' });
  assert.match(add.detail, /^다짐 · 그때 나는: 버스에서/, 'which of the two it will be is on the card');
  // Spaces and lines the title leaves out are saved, so they are on the card.
  for (const text of ['천천히\n걷자', '천천히  걷자', '가'.repeat(61)]) assert.ok(run('capture_insight', '', { insight_text: text })?.detail.includes(text), text);
  for (const fields of [{}, { insight_moment: '버스에서' }, { insight_text: '글', insight_moment: 'clear' }, { insight_text: '글', insight_kind: 'x' }]) {
    assert.equal(run('capture_insight', '', fields), null, JSON.stringify(fields));
  }
});

test('오늘의 한 줄: one blank is enough, an earlier line keeps its 다짐, and nothing is written while unread', () => {
  const lines = { '2026-12-22': { edits: [{ id: 'e', resolutionId: 's', situation: '급하게 먹을', action: '한 번 쉬었다', kept: true, at }] } };
  const add = run('set_resolution_line', '', { line_action: '알람을 맞췄다' }, undefined, { lines });
  assert.ok(add?.kind === 'set_resolution_line');
  assert.deepEqual([add.date, add.before, add.writing], [today, undefined, { resolutionId: 'r', situation: '', action: '알람을 맞췄다', kept: true }]);
  const missed = run('set_resolution_line', '', { date: '2026-12-22', line_action: '물부터 마시기', line_kept: 'false' }, undefined, { lines });
  assert.ok(missed?.kind === 'set_resolution_line');
  assert.deepEqual(missed.writing, { resolutionId: 's', situation: '급하게 먹을', action: '물부터 마시기', kept: false });
  // The 다짐 it goes under, how it will read, and all it replaces.
  assert.equal(missed.detail, "'천천히 먹기' 다짐의 한 줄이에요 · 필요했던 순간: \"급하게 먹을\", 다음에 할 일: \"물부터 마시기\" · 현재 필요했던 순간: \"급하게 먹을\", 내가 한 일: \"한 번 쉬었다\"");
  assert.deepEqual([missed.about, add.about?.text], [{ id: 's', kind: 'resolve', text: '천천히 먹기' }, '일찍 자기']);
  // To the letter: a 나는 that is only taken off shows, and so does the other mode alone.
  const said = { '2026-12-22': { edits: [{ ...lines['2026-12-22'].edits[0], situation: '', action: '나는 쉬겠다' }] } };
  const cardOf = (fields: Record<string, unknown>) => run('set_resolution_line', '', { date: '2026-12-22', ...fields }, undefined, { lines: said })!.detail.split(' · ').slice(1);
  assert.deepEqual(cardOf({ line_action: '쉬겠다' }), ['필요했던 순간: 비어 있어요, 내가 한 일: "쉬겠다"', '현재 필요했던 순간: 비어 있어요, 내가 한 일: "나는 쉬겠다"']);
  assert.deepEqual(cardOf({ line_kept: 'false' }), ['필요했던 순간: 비어 있어요, 다음에 할 일: "나는 쉬겠다"', '현재 필요했던 순간: 비어 있어요, 내가 한 일: "나는 쉬겠다"']);
  assert.match(add.detail, /일찍 자기/);
  assert.notEqual(add.detail.split(' · ')[1], missed.detail.split(' · ')[1], '나는 or 다음엔');
  const action = (operation: typeof add) => ({ kind: 'set_resolution_line', operation }) as unknown as Parameters<typeof isDeleteAction>[0];
  const long = '가'.repeat(150), full = { '2026-12-22': { edits: [{ ...lines['2026-12-22'].edits[0], action: long }] } };
  const emptied = run('set_resolution_line', '', { date: '2026-12-22', line_action: 'clear' }, undefined, { lines: full });
  assert.ok(emptied?.kind === 'set_resolution_line' && emptied.detail.includes(long) && isDeleteAction(action(emptied)));
  assert.ok(!isDeleteAction(action(add)) && !isDeleteAction(action(missed)));
  // Two lines of one day: the one about the 다짐 chosen now, else the latest.
  const two = { '2026-12-22': { edits: [...lines['2026-12-22'].edits, { id: 'f', resolutionId: 'r', situation: '', action: '일찍 누웠다', kept: true, at: '2026-12-19T00:00:00.000Z' }] } };
  const own = run('set_resolution_line', '', { date: '2026-12-22', line_action: '불을 껐다' }, undefined, { lines: two });
  assert.ok(own?.kind === 'set_resolution_line' && own.before?.id === 'f' && own.writing.resolutionId === 'r');
  // One that is too old for the prompt is still named. Without its 다짐, or with a 깨달음 in its place, there is no card.
  const older = [{ id: 's', kind: 'resolve' as const, text: '천천히 먹기', createdAt: at }];
  const fix = (allInsights?: WritingContext['allInsights']) => (['set_resolution_line', 'delete_resolution_line'] as const).map(kind =>
    run(kind, '', { date: '2026-12-22', ...(kind === 'set_resolution_line' && { line_action: '물부터' }) }, undefined, { lines, insights: [], allInsights })?.detail);
  for (const detail of fix(older)) assert.match(detail!, /^'천천히 먹기' 다짐의/);
  for (const all of [undefined, [], [{ ...older[0], kind: 'insight' as const }]]) assert.deepEqual(fix(all), [undefined, undefined]);
  const refused: [string, Record<string, unknown>, Partial<WritingContext>][] = [
    ['set_resolution_line', { line_action: '글' }, {}], ['set_resolution_line', {}, { lines }],
    ['set_resolution_line', { line_action: '글' }, { lines, resolution: null }],
    ['set_resolution_line', { line_action: '글', date: '2026-12-24' }, { lines }],
    ['set_resolution_line', { line_action: '글', line_kept: 'maybe' }, { lines }],
    ['set_resolution_line', { line_action: '가'.repeat(201) }, { lines }],
    ['set_resolution_line', { date: '2026-12-22', line_situation: 'clear', line_action: 'clear' }, { lines }],
    ['set_resolution_line', { date: '2026-12-22', line_action: '한 번 쉬었다' }, { lines }],
    ['delete_resolution_line', {}, { lines }],
  ];
  for (const [kind, fields, more] of refused) assert.equal(run(kind, '', fields, undefined, more), null, JSON.stringify(fields));
  assert.equal(run('delete_resolution_line', '', { date: '2026-12-22' }, undefined, { lines })?.detail, '\'천천히 먹기\' 다짐의 한 줄이에요 · 필요했던 순간: "급하게 먹을", 내가 한 일: "한 번 쉬었다"');
});

test('실수노트: the week text is whole, shows what it replaces, and a task link must be real', () => {
  const set = run('set_week_commitment', '', { commitment: '나가기 전에 확인' });
  assert.ok(set?.kind === 'set_week_commitment');
  assert.deepEqual([set.week, set.before, set.text], ['2026-12-26', '한 번 더 보기', '나가기 전에 확인']);
  assert.match(set.detail, /한 번 더 보기/);
  assert.equal(run('set_week_commitment', '', { commitment: '가'.repeat(2001) }), null);
  assert.equal(run('set_week_commitment', '', { commitment: '한 번 더 보기' }), null);
  assert.equal(run('set_week_commitment', '', { commitment: 'clear', date: '2026-12-01' }), null);
  const link = run('link_mistake_task', 'm1', { linked_task: 't2' });
  assert.ok(link?.kind === 'link_mistake_task');
  assert.deepEqual([link.before, link.task], ['t1', 't2']);
  assert.ok(run('link_mistake_task', 'm1', { linked_task: 'clear' }));
  for (const [id, task] of [['m1', 't1'], ['m2', 'clear'], ['m2', 'gone'], ['gone', 't1']]) assert.equal(run('link_mistake_task', id, { linked_task: task }), null);
});

test('버킷리스트: edits carry the stored wish with its other titles, and only one that was shown', () => {
  const edit = run('update_wish', 'w1', { title: '겨울 바다 보기', wish_done: 'true' }, bucket);
  assert.ok(edit?.kind === 'update_wish');
  assert.deepEqual(edit.after, { ...wishes[0], title: '겨울 바다 보기', done: true });
  assert.equal(edit.before, wishes[0]);
  assert.match(run('delete_wish', 'w1', {}, bucket)!.detail, /1개/);
  assert.equal(run('reorder_wishes', '', { ordered_ids: 'w2,w1' }, bucket)?.detail, '기타 배우기 → 바다 보기');
  assert.equal(run('add_wish', '', { title: '별 보기' })?.title, '별 보기');
  assert.equal(run('add_wish', '', { title: '바다 보기' }, bucket), null);
  assert.equal(run('add_wish', '', { title: '가'.repeat(301) }), null);
  assert.equal(run('update_wish', 'w1', { title: '바다 보기' }, bucket), null);
  assert.equal(run('update_wish', 'w1', { wish_done: 'yes' }, bucket), null);
  assert.equal(run('update_wish', 'w1', { wish_done: 'true' }), null);
  assert.equal(run('delete_wish', 'w1', {}, bucket, { shown: () => false }), null);
  assert.equal(run('delete_wish', 'w1', { title: 'x' }, bucket), null);
});

test('연습: clearing, pausing and linking keep to the rules of the app', () => {
  const edit = run('update_practice', 'p', { title: '통기타', goal: '한 곡', target_date: '2027-05-01', wish: '기타 배우기', source: 'habit:h2' }, growth);
  assert.ok(edit?.kind === 'update_practice');
  assert.deepEqual([edit.after.name, edit.after.goal, edit.after.target, edit.after.wishId, edit.after.link?.id, edit.after.unit], ['통기타', '한 곡', '2027-05-01', 'w2', 'h2', '곡']);
  const cleared = run('update_practice', 'p', { unit: 'clear', source: 'clear' }, growth);
  assert.ok(cleared?.kind === 'update_practice' && !('unit' in cleared.after) && !('link' in cleared.after));
  const back = run('update_practice', 'q', { practice_state: 'active' }, growth);
  assert.ok(back?.kind === 'update_practice' && !back.after.state && back.after.resumedAt);
  for (const fields of [{ target_date: '2027-02-30' }, { source: 'habit:h3' }, { source: 'task:gone' }, { wish: '없는 소망' }, { practice_state: 'gone' }, { title: '기타' }, { goal: '가'.repeat(2001) }, {}]) {
    assert.equal(run('update_practice', 'p', fields, growth), null, JSON.stringify(fields));
  }
  assert.equal(run('update_practice', 'q', { pinned: 'true' }, growth), null);
  assert.equal(run('update_practice', 'p', { title: '새 이름' }), null);
  assert.equal(run('add_practice', '', { title: '수영', source: 'habit:h1' }, growth), null);
  assert.equal(run('add_practice', '', { title: '수영', target_date: '2027-01-01' })?.kind, 'add_practice');
});

test('연습 기록: a new entry needs a live practice, a timer keeps its minutes', () => {
  const log = run('log_practice', 'p', { did: '코드 바꾸기', duration_minutes: '20', measured: '3' }, growth);
  assert.ok(log?.kind === 'log_practice');
  assert.deepEqual([log.after.day, log.after.seconds, log.after.value, log.after.unit], [today, 1200, '3', '곡']);
  assert.ok(run('update_practice_log', 'e', { next: '빠르게' }, growth));
  assert.ok(run('update_practice_log', 'f:x', { next: '빠르게' }, growth));
  for (const [kind, id, fields] of [
    ['log_practice', 'q', { did: '그리기' }], ['log_practice', 'p', { next: '다음' }], ['log_practice', 'p', { did: '일', date: '2026-12-24' }],
    ['log_practice', 'p', { did: '일', duration_minutes: '0' }], ['log_practice', 'p', { did: '일', measured: '많이' }],
    ['update_practice_log', 'f:x', { duration_minutes: '5' }], ['update_practice_log', 'f:y', { did: '몰래' }],
    ['update_practice_log', 'e', { did: 'clear', duration_minutes: 'clear' }], ['update_practice_log', 'e', { did: '코드 연습' }], ['delete_practice_log', 'f:y', {}],
  ] as const) assert.equal(run(kind, id, fields, growth), null, kind + JSON.stringify(fields));
  const erase = run('delete_practice_log', 'e', {}, growth);
  assert.ok(erase?.kind === 'delete_practice_log' && erase.other.length === 2);
  assert.match(erase.detail, /2개/);
});

test('한 가지 다짐: one per week, and a past week only takes its text and result', () => {
  assert.equal(run('set_practice_pledge', 'p', { pledge_text: '이틀에 한 번' }, growth)?.kind, 'set_practice_pledge');
  assert.equal(run('set_practice_pledge', 'p', { pledge_result: 'done' }, growth), null);
  const held = { ...growth, pledge };
  const edit = run('set_practice_pledge', 'p', { pledge_text: '이틀에 한 번', pledge_result: 'some' }, held);
  assert.ok(edit?.kind === 'set_practice_pledge' && edit.before === pledge);
  assert.deepEqual([edit.after.id, edit.after.text, edit.after.result], ['k', '이틀에 한 번', 'some']);
  assert.match(edit.detail, /매일 십 분/);
  // Another 연습 takes it over only with its own words, and the card names what is lost.
  const linked: WritingTargets = { ...growth, practices: [...growth.practices!, practice('z', '수영')], pledge: { ...pledge, link: { kind: 'habit', id: 'h1', since: 1 } } };
  assert.equal(run('set_practice_pledge', 'z', { pledge_result: 'done' }, linked), null);
  const moved = run('set_practice_pledge', 'z', { pledge_text: '한 바퀴 돌기' }, linked);
  assert.ok(moved?.kind === 'set_practice_pledge' && moved.after.practiceId === 'z' && !moved.after.link);
  assert.match(moved.detail, /기타 연습에서.*습관·할 일 연결 해제/);
  for (const at of [growth, held]) assert.equal(run('set_practice_pledge', 'p', { pledge_text: 'clear' }, at), null);
  const past = { ...held, week: '2026-12-07', pledge: { ...pledge, week: '2026-12-07' } };
  assert.ok(run('set_practice_pledge', 'p', { pledge_result: 'closed' }, past));
  assert.equal(run('set_practice_pledge', 'p', { source: 'habit:h2' }, past), null);
  assert.equal(run('set_practice_pledge', 'p', { pledge_text: '늦은 다짐' }, { ...past, pledge: undefined }), null);
  assert.equal(run('delete_practice_pledge', 'k', {}, held)?.title, '매일 십 분 · 12월 21일 – 12월 27일');
  // A week that is over is named as well, for a change and for a deletion.
  assert.equal(run('delete_practice_pledge', 'k', {}, past)?.title, '매일 십 분 · 12월 7일 – 12월 13일');
  assert.match(run('set_practice_pledge', 'p', { pledge_result: 'closed' }, past)!.title, /12월 7일 – 12월 13일$/);
  assert.equal(run('delete_practice_pledge', 'other', {}, held), null);
});

test('피부: only a step of today, to a value it does not have', () => {
  assert.deepEqual(run('check_skin', 'am', { half: 'morning', checked: 'true' }, skin), { kind: 'check_skin', date: today, step: '0:am', checked: true, title: '세안하기', detail: '아침 · 완료' });
  assert.equal(run('check_skin', '', { exercise: 'true' }, skin)?.kind, 'check_skin');
  for (const [id, fields] of [['pm', { half: 'evening', checked: 'true' }], ['pm', { half: 'morning', checked: 'true' }], ['', { exercise: 'false' }], ['am', { exercise: 'true' }], ['am', { half: 'morning' }]] as const) {
    assert.equal(run('check_skin', id, fields, skin), null, id + JSON.stringify(fields));
  }
  assert.equal(run('check_skin', 'am', { half: 'morning', checked: 'true' }, undefined, { attachment: { date: '2026-12-22', writing: skin } }), null);
});

test('every deletion here is confirmed and said to be final', () => {
  for (const kind of ['delete_wish', 'delete_practice_log', 'delete_practice_pledge'] as const) assert.ok(isDeleteAction(kind) && isIrreversibleDeleteAction(kind));
});
