import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { FocusSession, Habit, HabitLog, Task, TaskCompletion } from '../../lib/shared';
import { AiError, classifyStatus, describeHttpFailure, describeInvalid, isRetryable, scrubSecrets, shouldRetryWithoutFallback } from './errors.ts';
import { AI_MODELS, cleanKey, DEFAULT_MODEL, estimateCostUsd, hasServerFallback, isModelId, looksLikeKey, maskKey, usageLine } from './models.ts';
import { blockChanges, checkPlan, collectCandidates, planWindow, planWindowForDay, type PlanCandidate } from './plan.ts';
import {
  BREAKDOWN_SYSTEM, breakdownUser, buildCommandTaskTree, collectCommandTaskIds, COMMAND_SYSTEM, commandUser,
  DIARY_PROMPT_SYSTEM, diaryPromptUser, MISTAKE_ORGANIZE_SYSTEM, mistakeOrganizeUser, ORGANIZE_SYSTEM, organizeUser,
  PLAN_SYSTEM, planUser, REVIEW_SYSTEM, reviewUser,
} from './prompts.ts';
import { formatReviewCopyText, gatherWeek, reviewRange } from './review.ts';
import {
  breakdownSchema, commandSchema, diaryPromptSchema, mistakeOrganizeSchema, organizeSchema, parseBreakdown,
  parseCommandReply, parseDiaryPrompts, parseOrganized, parseOrganizedMistakeWeek, parseRawPlan, parseReview, planSchema,
} from './schemas.ts';
import { describeNow, formatHHMM, formatKoreanDate, formatTimeRange, nowContext, parseHHMM, parseIsoDate, roundUp } from './time.ts';

const TZ = 'Asia/Seoul';
const TODAY = Temporal.PlainDate.from('2026-11-24');
// 2026-11-24 14:07 in Seoul.
const NOW = Temporal.ZonedDateTime.from({ year: 2026, month: 11, day: 24, hour: 14, minute: 7, timeZone: TZ }).toInstant();

const at = (date: string, minutes: number | null) => Temporal.PlainDate.from(date)
  .toZonedDateTime({ timeZone: TZ, plainTime: minutes === null ? undefined : Temporal.PlainTime.from({ hour: Math.floor(minutes / 60), minute: minutes % 60 }) })
  .toInstant().toString();

let n = 0;
function task(extra: Partial<Task>): Task {
  n += 1;
  return {
    id: 'task-' + n, user_id: 'u', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', project_id: null, section_id: null,
    parent_task_id: null, title: '할 일 ' + n, notes: null, priority: 4, position: n, due_at: null, all_day: false, timezone: TZ,
    recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null,
    duration_minutes: null, completed_at: null, ...extra,
  };
}

// ---------------------------------------------------------------------------------------------- models

test('cost estimate uses the per-million price of each model', () => {
  assert.equal(estimateCostUsd('claude-opus-5-5', { input: 1_000_000, output: 1_000_000 }), 24);
  assert.equal(estimateCostUsd('claude-sonnet-5-5', { input: 1_000_000, output: 0 }), 2);
  assert.ok(Math.abs(estimateCostUsd('claude-haiku-5-5', { input: 2_000, output: 1_000 }) - 0.0007) < 1e-12);
});

test('usage line reads the way the screens show it', () => {
  assert.equal(usageLine('claude-opus-5-5', { input: 1234, output: 567 }), '입력 1,234 · 출력 567 토큰 · 약 $0.02');
  assert.equal(usageLine('claude-sonnet-5-5', { input: 800, output: 200 }), '입력 800 · 출력 200 토큰 · 약 $0.004');
  assert.equal(usageLine('claude-haiku-5-5', { input: 900, output: 300 }), '입력 900 · 출력 300 토큰 · $0.001 미만');
});

test('keys are cleaned, checked and masked without revealing them', () => {
  const key = 'sk-ant-api03-' + 'x'.repeat(80) + 'abcd';
  assert.equal(cleanKey(`  "${key}"\n`), key);
  assert.equal(cleanKey(key.slice(0, 20) + ' \n' + key.slice(20)), key);
  assert.ok(looksLikeKey(key));
  assert.ok(!looksLikeKey('sk-ant-short'));
  assert.ok(!looksLikeKey('키를 여기에'));
  assert.equal(maskKey(key), 'sk-ant-…abcd');
  assert.equal(maskKey('other-key-1234567890wxyz'), '…wxyz');
  assert.ok(!maskKey(key).includes('api03'));
});

test('only the three offered models are accepted, and Haiku has no server fallback', () => {
  assert.ok(isModelId('claude-opus-5-5'));
  assert.ok(!isModelId('claude-opus-5-5-20260401'));
  assert.ok(hasServerFallback('claude-opus-5-5'));
  assert.ok(hasServerFallback('claude-sonnet-5-5'));
  assert.ok(!hasServerFallback('claude-haiku-5-5'));
});

// ---------------------------------------------------------------------------------------------- errors

test('HTTP errors map to kinds the owner can act on', () => {
  assert.equal(classifyStatus(401, 'authentication_error'), 'bad_key');
  assert.equal(classifyStatus(402, 'billing_error'), 'no_credit');
  assert.equal(classifyStatus(400, 'invalid_request_error', null, 'Your credit balance is too low to access the Anthropic API.'), 'no_credit');
  assert.equal(classifyStatus(400, 'invalid_request_error', null, 'messages: something'), 'bad_request');
  assert.equal(classifyStatus(403, 'permission_error'), 'permission');
  assert.equal(classifyStatus(404, 'not_found_error'), 'model_unavailable');
  assert.equal(classifyStatus(429, 'rate_limit_error'), 'rate_limit');
  assert.equal(classifyStatus(429, 'rate_limit_error', 'enforced_spend_limit_reached'), 'spend_limit');
  assert.equal(classifyStatus(529, 'overloaded_error'), 'overloaded');
  assert.equal(classifyStatus(500, 'api_error'), 'server');
  assert.ok(isRetryable('rate_limit'));
  assert.ok(!isRetryable('bad_key'));
});

test('only a 400 invalid_request_error on a request that sent fallbacks is retried without them', () => {
  const base = { sentFallback: true, status: 400, type: 'invalid_request_error', aborted: false };
  assert.ok(shouldRetryWithoutFallback(base));
  assert.ok(!shouldRetryWithoutFallback({ ...base, sentFallback: false }));
  assert.ok(!shouldRetryWithoutFallback({ ...base, aborted: true }));
  assert.ok(!shouldRetryWithoutFallback({ ...base, status: 401, type: 'authentication_error' }));
  assert.ok(!shouldRetryWithoutFallback({ ...base, status: 429, type: 'rate_limit_error' }));
  assert.ok(!shouldRetryWithoutFallback({ ...base, status: 500, type: 'api_error' }));
  assert.ok(!shouldRetryWithoutFallback({ ...base, type: 'billing_error' }));
  assert.ok(!shouldRetryWithoutFallback({ ...base, status: undefined, type: undefined }));
});

test('error details keep status, type, message and request id, and never a key', () => {
  const key = 'sk-ant-api03-' + 'A'.repeat(90);
  assert.equal(
    describeHttpFailure({ status: 401, type: 'authentication_error', message: 'invalid x-api-key', requestId: 'req_011CSHoEeqs5C35K2UUqR7Fy' }),
    'HTTP 401 · authentication_error · invalid x-api-key · req_011CSHoEeqs5C35K2UUqR7Fy',
  );
  const leaked = describeHttpFailure({ status: 400, type: 'invalid_request_error', message: `bad header Authorization: Bearer ${key} and ${key}` });
  assert.ok(!leaked.includes('AAAAAAAAAA'));
  assert.match(leaked, /Bearer \*\*\* and sk-ant-\*\*\*/);
  assert.equal(scrubSecrets('token ' + 'x9'.repeat(30) + ' end'), 'token *** end');
  assert.equal(scrubSecrets('fallbacks: Extra inputs are not permitted'), 'fallbacks: Extra inputs are not permitted');
  const long = describeHttpFailure({ status: 400, message: '가'.repeat(500) });
  assert.ok(long.length < 230 && long.endsWith('…'));
  assert.equal(describeHttpFailure({ requestId: 'not-a-request-id' }), '자세한 정보 없음');
  assert.equal(describeHttpFailure({ type: 'APIConnectionError', message: 'Network request failed' }), 'APIConnectionError · Network request failed');
});

test('invalid replies are described by shape only', () => {
  assert.equal(describeInvalid(undefined, 'tasks'), 'JSON 아님');
  assert.equal(describeInvalid([1], 'tasks'), '객체 아님');
  assert.equal(describeInvalid({ items: [] }, 'tasks'), 'tasks 없음');
  assert.equal(describeInvalid({ steps: [] }, 'steps'), 'steps 비어 있음');
  assert.equal(describeInvalid({ blocks: 'x' }, 'blocks'), 'blocks 형식이 다름');
  assert.equal(new AiError('invalid', 'tasks 없음').detail, 'tasks 없음');
  assert.equal(new AiError('offline').detail, null);
});

// ---------------------------------------------------------------------------------------------- time

test('clock and date parsing is strict', () => {
  assert.equal(parseHHMM('09:30'), 570);
  assert.equal(parseHHMM('9:05'), 545);
  assert.equal(parseHHMM('24:00'), null);
  assert.equal(parseHHMM('7pm'), null);
  assert.equal(parseHHMM(null), null);
  assert.equal(formatHHMM(570), '09:30');
  assert.equal(parseIsoDate('2026-02-30'), null);
  assert.equal(parseIsoDate('2026-11-24')?.toString(), '2026-11-24');
  assert.equal(parseIsoDate('11/24'), null);
  assert.equal(formatKoreanDate(TODAY), '11월 24일 (화)');
  assert.equal(roundUp(847), 850);
});

test('"now" is described in the owner\'s time zone', () => {
  const now = nowContext(NOW, TZ);
  assert.deepEqual(now, { date: '2026-11-24', weekday: '화요일', time: '14:07', minutes: 847, timeZone: TZ });
  assert.equal(describeNow(now), '지금: 2026-11-24 화요일 14:07 (시간대 Asia/Seoul)');
});

// ---------------------------------------------------------------------------------------------- 메모 정리

test('organize schema limits lists to the existing names', () => {
  const schema = organizeSchema(['업무', '개인'], TODAY).json as { properties: { tasks: { items: { properties: { list: unknown } } } } };
  assert.deepEqual(schema.properties.tasks.items.properties.list, { anyOf: [{ type: 'string', enum: ['업무', '개인'] }, { type: 'null' }] });
});

test('organized tasks are cleaned, keep nullable dates when undated, and drop unknown lists/bad values', () => {
  const result = parseOrganized({
    tasks: [
      { title: '  치과   예약 전화 ', date: '2026-11-25', time: '10:00', list: '개인', priority: 2, duration_minutes: 15, subtasks: ['번호 찾기', ''] },
      { title: '보고서 초안', date: '2026-13-01', time: null, list: '회사', priority: 9, duration_minutes: -5, subtasks: 'x' },
      { title: '언젠가 책 읽기', date: null, time: null, list: null, priority: 4, duration_minutes: null, subtasks: [] },
      { title: '운동', date: null, time: '19:00', list: null, priority: 3, duration_minutes: null, subtasks: [] },
      { title: '', date: null },
      'nonsense',
    ],
  }, ['업무', '개인'], TODAY);
  assert.deepEqual(result, [
    { title: '치과 예약 전화', date: '2026-11-25', minutes: 600, list: '개인', priority: 2, durationMinutes: 15, subtasks: ['번호 찾기'] },
    { title: '보고서 초안', date: null, minutes: null, list: null, priority: 4, durationMinutes: null, subtasks: [] },
    { title: '언젠가 책 읽기', date: null, minutes: null, list: null, priority: 4, durationMinutes: null, subtasks: [] },
    { title: '운동', date: '2026-11-24', minutes: 1140, list: null, priority: 3, durationMinutes: null, subtasks: [] },
  ]);
  assert.equal(parseOrganized({ nope: [] }, [], TODAY), null);
  assert.deepEqual(parseOrganized({ tasks: [] }, [], TODAY), []);
});

// ---------------------------------------------------------------------------------------------- 하루 계획

test('candidates are today\'s and overdue top-level tasks; later times today stay fixed', () => {
  const tasks = [
    task({ id: 'overdue', title: '보고서', priority: 1, due_at: at('2026-11-22', null), all_day: true }),
    task({ id: 'later', title: '디자인 리뷰', priority: 2, due_at: at('2026-11-24', 16 * 60), duration_minutes: 60 }),
    task({ id: 'earlier', title: '전화', priority: 3, due_at: at('2026-11-24', 10 * 60) }),
    task({ id: 'allday', title: '장보기', due_at: at('2026-11-24', null), all_day: true }),
    task({ id: 'tomorrow', due_at: at('2026-11-25', null), all_day: true }),
    task({ id: 'undated' }),
    task({ id: 'sub', parent_task_id: 'overdue', due_at: at('2026-11-24', null), all_day: true }),
    task({ id: 'vitamin', due_at: at('2026-11-24', null), all_day: true, recurrence_rule: 'FREQ=DAILY' }),
    task({ id: 'done', due_at: at('2026-11-24', null), all_day: true, completed_at: '2026-11-24T01:00:00Z' }),
  ];
  const candidates = collectCandidates(tasks, NOW);
  assert.deepEqual(candidates.map((c) => c.id), ['overdue', 'later', 'earlier', 'allday']);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  assert.equal(byId.get('later')!.fixedMinutes, 16 * 60);
  assert.equal(byId.get('earlier')!.fixedMinutes, null);
  assert.equal(byId.get('earlier')!.overdue, true);
  assert.equal(byId.get('overdue')!.overdue, true);
  assert.equal(byId.get('allday')!.overdue, false);
});

test('the plan window starts at now (rounded) and needs at least 15 minutes', () => {
  assert.deepEqual(planWindow(540, 1320, 847), { start: 850, end: 1320 });
  assert.deepEqual(planWindow(540, 1320, 300), { start: 540, end: 1320 });
  assert.equal(planWindow(540, 1320, 1310), null);
});

function candidate(id: string, extra: Partial<PlanCandidate> = {}): PlanCandidate {
  return { id, title: id, priority: 3, durationMinutes: null, fixedMinutes: null, overdue: false, dueDate: '2026-11-24', notes: null, task: task({ id }), ...extra };
}

test('the checked plan keeps fixed times, clamps into the window and refuses overlaps', () => {
  const candidates = [
    candidate('fixed', { fixedMinutes: 960, durationMinutes: 60 }),
    candidate('a', { priority: 1, durationMinutes: 50 }),
    candidate('b'),
    candidate('c'),
    candidate('d'),
    candidate('e'),
  ];
  const raw = parseRawPlan({
    blocks: [
      { task_id: 'fixed', start: '17:00', minutes: 30 }, // the model moved it: ignored
      { task_id: 'a', start: '13:00', minutes: 50 }, // before the window: pulled to 14:10
      { task_id: 'b', start: '15:30', minutes: 60 }, // overlaps the fixed 16:00 block
      { task_id: 'c', start: '21:30', minutes: 60 }, // runs past the end: trimmed to 30
      { task_id: 'ghost', start: '18:00', minutes: 30 }, // unknown id
      { task_id: 'a', start: '19:00', minutes: 30 }, // repeated id
      { task_id: 'd', start: '22:00', minutes: 30 }, // no room left
    ],
    left_out: [{ task_id: 'e', reason: '내일로 미루는 편이 낫습니다' }, { task_id: 'ghost', reason: '?' }],
    note: '보고서부터 시작합니다.',
  })!;
  const plan = checkPlan(raw, candidates, { start: 850, end: 1320 });
  assert.deepEqual(plan.blocks.map((b) => [b.candidate.id, b.start, b.minutes, b.fixed]), [
    ['a', 850, 50, false], ['fixed', 960, 60, true], ['c', 1290, 30, false],
  ]);
  assert.deepEqual(plan.leftOut.map((l) => [l.candidate.id, l.reason]), [
    ['d', '오늘 남은 시간이 부족합니다'], ['b', '다른 일과 시간이 겹칩니다'], ['e', '내일로 미루는 편이 낫습니다'],
  ]);
  assert.equal(plan.note, '보고서부터 시작합니다.');
  assert.deepEqual(blockChanges(plan.blocks[0]), { time: true, duration: false });
  assert.deepEqual(blockChanges(plan.blocks[1]), { time: false, duration: false });
  assert.deepEqual(blockChanges(plan.blocks[2]), { time: true, duration: true });
});

test('tasks the model did not mention are listed as left out', () => {
  const plan = checkPlan({ blocks: [], leftOut: [], note: null }, [candidate('x')], { start: 600, end: 700 });
  assert.deepEqual(plan.leftOut.map((l) => [l.candidate.id, l.reason]), [['x', null]]);
});

test('plan schema pins task ids to the ones sent', () => {
  const schema = planSchema(['a', 'b']).json as { properties: { blocks: { items: { properties: { task_id: unknown } } } } };
  assert.deepEqual(schema.properties.blocks.items.properties.task_id, { type: 'string', enum: ['a', 'b'] });
  assert.equal(parseRawPlan({ left_out: [] }), null);
});

// ---------------------------------------------------------------------------------------------- 쪼개기

test('breakdown steps skip existing subtasks and duplicates, and cap at eight', () => {
  const steps = parseBreakdown({
    steps: [
      { title: '자료 모으기', minutes: 30 }, { title: '피그마 코멘트 모으기', minutes: 20 }, { title: '자료  모으기', minutes: 10 },
      { title: '목차 정하기', minutes: 0 }, ...Array.from({ length: 10 }, (_, i) => ({ title: '단계 ' + i, minutes: 15 })),
    ],
  }, ['피그마 코멘트 모으기']);
  assert.equal(steps!.length, 8);
  assert.deepEqual(steps!.slice(0, 2), [{ title: '자료 모으기', minutes: 30 }, { title: '목차 정하기', minutes: null }]);
  assert.equal(parseBreakdown({ steps: [{ title: '피그마 코멘트 모으기', minutes: 5 }] }, ['피그마 코멘트 모으기']), null);
  assert.ok(breakdownSchema([]).json);
});

// ---------------------------------------------------------------------------------------------- 주간 돌아보기

test('review replies are checked field by field', () => {
  assert.deepEqual(parseReview({
    headline: ' 집중이 꾸준한 한 주였습니다 ', wins: ['a', 3, ''], slipped: [], patterns: 'x',
    suggestions: [{ title: '보고서 30분만 쓰기', as_task: true }, { title: '', as_task: true }, { title: '저녁엔 쉬기', as_task: 'yes' }],
  }), {
    headline: '집중이 꾸준한 한 주였습니다', wins: ['a'], slipped: [], patterns: [],
    suggestions: [{ title: '보고서 30분만 쓰기', asTask: true }, { title: '저녁엔 쉬기', asTask: false }],
  });
  assert.equal(parseReview({ wins: [] }), null);
});

test('the week is gathered per local day', () => {
  const range = reviewRange(TODAY);
  assert.deepEqual(range, { from: '2026-11-18', to: '2026-11-24' });
  const done = task({ title: '회의실 예약', project_id: 'p1', completed_at: at('2026-11-24', 9 * 60) });
  const completions: TaskCompletion[] = [
    { task: done, completed_at: at('2026-11-24', 9 * 60), occurrence_due_at: null },
    { task: task({ title: '오래된 일' }), completed_at: at('2026-11-10', 9 * 60), occurrence_due_at: null },
  ];
  const habit: Habit = {
    id: 'h1', user_id: 'u', created_at: '', name: '물 8잔', cadence: 'daily', target_count: 8, timezone: TZ, start_date: '2026-10-01', archived_at: null,
  };
  const log = (date: string, status: HabitLog['status'], count: number): HabitLog => ({ user_id: 'u', habit_id: 'h1', log_date: date, status, count, created_at: '' });
  const focus: FocusSession = {
    id: 'f1', user_id: 'u', created_at: '', task_id: null, habit_id: null, started_at: at('2026-11-23', 10 * 60),
    ended_at: at('2026-11-23', 10 * 60 + 50), planned_seconds: 3000, status: 'completed',
  };
  const facts = gatherWeek({
    range, timeZone: TZ, completions,
    openTasks: [task({ title: '보고서', priority: 1, due_at: at('2026-11-22', null), all_day: true }), task({ title: '오늘 일', due_at: at('2026-11-24', null), all_day: true })],
    habits: [habit], habitLogs: new Map([['h1', [log('2026-11-18', 'completed', 8), log('2026-11-19', 'completed', 5), log('2026-11-20', 'skipped', 0)]]]),
    focusSessions: [focus], listNames: new Map([['p1', '업무']]),
  });
  assert.deepEqual(facts.completed, [{ title: '회의실 예약', date: '2026-11-24', list: '업무' }]);
  assert.deepEqual(facts.overdue, [{ title: '보고서', dueDate: '2026-11-22', priority: 1, list: null }]);
  assert.deepEqual(facts.habits, [{ name: '물 8잔', cadence: 'daily', target: 8, doneDays: 1, days: '●◐–····' }]);
  assert.equal(facts.focus.find((d) => d.date === '2026-11-23')!.minutes, 50);
  assert.equal(facts.focus.length, 7);
});

test('default model is Sonnet 5.5 and listed first', () => {
  assert.equal(DEFAULT_MODEL, 'claude-sonnet-5-5');
  assert.equal(AI_MODELS[0].id, 'claude-sonnet-5-5');
  assert.match(AI_MODELS[0].note, /기본/);
});

// ---------------------------------------------------------------------------------------------- 자유 부탁

const EMPTY_HABIT_META = {
  habitTimeOfDay: null,
  habitAfter: null,
  habitDays: null,
  habitWeekdays: null,
  habitMinutes: null,
  habitEmoji: null,
} as const;

test('command schema pins task ids, habit ids, habit_after, weekdays, and list names (including inbox)', () => {
  const populated = commandSchema({ listNames: ['업무', '개인'], taskIds: ['t1', 't2'], habitIds: ['h1'], today: TODAY });
  assert.equal(populated.rootKey, 'actions');
  const props = (populated.json as { properties: { actions: { items: { properties: Record<string, unknown> } } } })
    .properties.actions.items.properties;
  assert.deepEqual(props.task_id, { anyOf: [{ type: 'string', enum: ['t1', 't2'] }, { type: 'null' }] });
  assert.deepEqual(props.habit_id, { anyOf: [{ type: 'string', enum: ['h1'] }, { type: 'null' }] });
  assert.deepEqual(props.list, { anyOf: [{ type: 'string', enum: ['inbox', '업무', '개인'] }, { type: 'null' }] });
  assert.deepEqual(
    (props.habit_after as { anyOf: { enum?: string[] }[] }).anyOf[0].enum,
    ['none', 'wake', 'h1'],
  );
  assert.deepEqual(props.habit_weekdays, {
    anyOf: [{ type: 'array', items: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7] } }, { type: 'null' }],
  });
  const kinds = (props.kind as { enum: string[] }).enum;
  for (const expected of ['update_habit', 'archive_habit', 'unarchive_habit', 'delete_habit']) {
    assert.ok(kinds.includes(expected), `missing kind ${expected}`);
  }

  const empty = commandSchema({ listNames: [], taskIds: [], habitIds: [], today: TODAY });
  const emptyProps = (empty.json as { properties: { actions: { items: { properties: Record<string, unknown> } } } })
    .properties.actions.items.properties;
  assert.deepEqual(emptyProps.task_id, { type: 'null' });
  assert.deepEqual(emptyProps.habit_id, { type: 'null' });
  assert.deepEqual(emptyProps.list, { anyOf: [{ type: 'string', enum: ['inbox'] }, { type: 'null' }] });
  assert.deepEqual(
    (emptyProps.habit_after as { anyOf: { enum?: string[] }[] }).anyOf[0].enum,
    ['none', 'wake'],
  );
});

test('parseCommandReply validates all action kinds, normalizes fields, and drops invalid entries', () => {
  const ctx = { listNames: ['업무', '개인'], taskIds: ['t1', 't2', 't3'], habitIds: ['h1', 'h2'], today: TODAY };
  const parsed = parseCommandReply({
    reply: '요청하신 내용을 준비했습니다.',
    actions: [
      // add_task with time only -> defaults date to today; reminder 30m
      {
        kind: 'add_task', title: '  치과  예약 ', date: null, time: '15:00', duration_minutes: 60, priority: 2,
        list: '개인', notes: '  보험증 챙기기 ', subtasks: ['접수', ''], reminder_minutes: 30,
      },
      // add_task with empty title -> dropped
      { kind: 'add_task', title: '   ', date: '2026-11-25', time: '10:00' },
      // update_task clearing date, duration, list -> inbox, reminder off
      {
        kind: 'update_task', task_id: 't1', date: 'clear', time: '14:00', duration_minutes: 0,
        list: 'inbox', reminder_minutes: -1,
      },
      // update_task clearing time only + setting on-time reminder
      { kind: 'update_task', task_id: 't2', time: 'clear', reminder_minutes: 0 },
      // update_task with zero actual changes -> dropped
      { kind: 'update_task', task_id: 't2', title: '  ', date: 'bad-date', duration_minutes: -10, reminder_minutes: -5 },
      // update_task with hallucinated task_id -> dropped
      { kind: 'update_task', task_id: 'ghost', title: '새 제목' },
      // complete_task valid + hallucinated
      { kind: 'complete_task', task_id: 't2' },
      { kind: 'complete_task', task_id: 'ghost' },
      // delete_task valid + hallucinated
      { kind: 'delete_task', task_id: 't3' },
      { kind: 'delete_task', task_id: 'ghost' },
      // add_habit valid + empty title
      { kind: 'add_habit', title: '물 마시기', habit_cadence: 'daily', habit_target: 8, habit_reminder_time: '8:05' },
      { kind: 'add_habit', title: '', habit_cadence: 'weekly', habit_target: 3 },
      // set_habit_reminder valid (off) + invalid id + invalid time
      { kind: 'set_habit_reminder', habit_id: 'h1', habit_reminder_time: 'off' },
      { kind: 'set_habit_reminder', habit_id: 'ghost', habit_reminder_time: '09:00' },
      { kind: 'set_habit_reminder', habit_id: 'h1', habit_reminder_time: '25:99' },
      // unknown kind -> dropped
      { kind: 'launch_rockets', title: 'nope' },
    ],
  }, ctx);

  assert.ok(parsed);
  assert.equal(parsed.reply, '요청하신 내용을 준비했습니다.');
  assert.equal(parsed.actions.length, 7);

  assert.deepEqual(parsed.actions[0], {
    kind: 'add_task', taskId: null, habitId: null, title: '치과 예약', date: '2026-11-24', minutes: 900,
    durationMinutes: 60, priority: 2, list: '개인', notes: '보험증 챙기기', subtasks: ['접수'],
    reminderMinutes: 30, habitCadence: null, habitTarget: null, habitReminderTime: null, ...EMPTY_HABIT_META,
  });
  assert.deepEqual(parsed.actions[1], {
    kind: 'update_task', taskId: 't1', habitId: null, title: null, date: 'clear', minutes: null,
    durationMinutes: 'clear', priority: null, list: 'inbox', notes: null, subtasks: [],
    reminderMinutes: 'off', habitCadence: null, habitTarget: null, habitReminderTime: null, ...EMPTY_HABIT_META,
  });
  assert.deepEqual(parsed.actions[2], {
    kind: 'update_task', taskId: 't2', habitId: null, title: null, date: null, minutes: 'clear',
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [],
    reminderMinutes: 0, habitCadence: null, habitTarget: null, habitReminderTime: null, ...EMPTY_HABIT_META,
  });
  assert.equal(parsed.actions[3].kind, 'complete_task');
  assert.equal(parsed.actions[3].taskId, 't2');
  assert.equal(parsed.actions[4].kind, 'delete_task');
  assert.equal(parsed.actions[4].taskId, 't3');
  assert.deepEqual(parsed.actions[5], {
    kind: 'add_habit', taskId: null, habitId: null, title: '물 마시기', date: null, minutes: null,
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [],
    reminderMinutes: null, habitCadence: 'daily', habitTarget: 8, habitReminderTime: '08:05', ...EMPTY_HABIT_META,
  });
  assert.deepEqual(parsed.actions[6], {
    kind: 'set_habit_reminder', taskId: null, habitId: 'h1', title: null, date: null, minutes: null,
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [],
    reminderMinutes: null, habitCadence: null, habitTarget: null, habitReminderTime: 'off', ...EMPTY_HABIT_META,
  });

  // Pure question reply with no actions is valid
  assert.deepEqual(parseCommandReply({ reply: '오늘은 할 일이 3개 있습니다.', actions: [] }, ctx), {
    reply: '오늘은 할 일이 3개 있습니다.', actions: [],
  });
  const dateDefaults = parseCommandReply({
    reply: '추가할게요.',
    actions: [
      { kind: 'add_task', title: '장보기', date: null, time: null },
      { kind: 'add_task', title: '언젠가 책 읽기', date: 'clear', time: null },
    ],
  }, ctx);
  assert.equal(dateDefaults?.actions[0]?.date, '2026-11-24');
  assert.equal(dateDefaults?.actions[1]?.date, null);
  // Missing actions or completely empty reply+actions returns null
  assert.equal(parseCommandReply({ reply: 'hi' }, ctx), null);
  assert.equal(parseCommandReply({ reply: '', actions: [] }, ctx), null);

  // Caps at 20 actions
  const many = parseCommandReply({
    reply: '많이 추가합니다.',
    actions: Array.from({ length: 25 }, (_, i) => ({ kind: 'add_task', title: `할 일 ${i}` })),
  }, ctx);
  assert.equal(many!.actions.length, 20);
});

test('parseCommandReply handles add_habit metadata, update_habit, archive_habit, unarchive_habit, and delete_habit', () => {
  const ctx = { listNames: [], taskIds: [], habitIds: ['h1', 'h2'], today: TODAY };
  const parsed = parseCommandReply({
    intent: 'suggest',
    reply: '습관 변경 사항을 준비했습니다.',
    actions: [
      // add_habit with full metadata (weekdays unsorted + duplicates, after existing habit)
      {
        kind: 'add_habit', title: '이불 빨래', habit_cadence: 'weekly', habit_target: 1,
        habit_time_of_day: 'morning', habit_after: 'h1', habit_days: 'rest',
        habit_weekdays: [2, 1, 2], habit_minutes: 40, habit_emoji: '🧺', habit_reminder_time: '09:00',
      },
      // add_habit ignores clear sentinels ('all', 'none', [], 0)
      {
        kind: 'add_habit', title: '스트레칭', habit_cadence: 'daily', habit_target: 1,
        habit_after: 'none', habit_days: 'all', habit_weekdays: [], habit_minutes: 0, habit_emoji: '너무 긴 문자열입니다',
      },
      // update_habit with metadata changes + clears
      {
        kind: 'update_habit', habit_id: 'h1', title: '물 2L 마시기', habit_time_of_day: 'afternoon',
        habit_after: 'none', habit_days: 'all', habit_weekdays: [], habit_minutes: 0, habit_emoji: '💧',
        habit_reminder_time: 'off',
      },
      // update_habit chaining to h1 + setting weekdays (all 7 days -> 'clear')
      { kind: 'update_habit', habit_id: 'h2', habit_after: 'h1', habit_weekdays: [1, 2, 3, 4, 5, 6, 7], habit_minutes: 25 },
      // update_habit self-link only -> dropped (no valid change)
      { kind: 'update_habit', habit_id: 'h1', habit_after: 'h1' },
      // update_habit zero change -> dropped
      { kind: 'update_habit', habit_id: 'h1', title: '  ', habit_minutes: 999, habit_weekdays: [9] },
      // update_habit unknown habit_id -> dropped
      { kind: 'update_habit', habit_id: 'ghost', title: '수정' },
      // archive / unarchive / delete valid + hallucinated
      { kind: 'archive_habit', habit_id: 'h1' },
      { kind: 'archive_habit', habit_id: 'ghost' },
      { kind: 'unarchive_habit', habit_id: 'h2' },
      { kind: 'unarchive_habit', habit_id: 'ghost' },
      { kind: 'delete_habit', habit_id: 'h2' },
      { kind: 'delete_habit', habit_id: 'ghost' },
    ],
  }, ctx);

  assert.ok(parsed);
  assert.equal(parsed.autoAdd, undefined);
  assert.equal(parsed.actions.length, 7);

  assert.deepEqual(parsed.actions[0], {
    kind: 'add_habit', taskId: null, habitId: null, title: '이불 빨래', date: null, minutes: null,
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [], reminderMinutes: null,
    habitCadence: 'weekly', habitTarget: 1, habitReminderTime: '09:00',
    habitTimeOfDay: 'morning', habitAfter: 'h1', habitDays: 'rest', habitWeekdays: [1, 2], habitMinutes: 40, habitEmoji: '🧺',
  });
  assert.deepEqual(parsed.actions[1], {
    kind: 'add_habit', taskId: null, habitId: null, title: '스트레칭', date: null, minutes: null,
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [], reminderMinutes: null,
    habitCadence: 'daily', habitTarget: 1, habitReminderTime: null, ...EMPTY_HABIT_META,
  });
  assert.deepEqual(parsed.actions[2], {
    kind: 'update_habit', taskId: null, habitId: 'h1', title: '물 2L 마시기', date: null, minutes: null,
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [], reminderMinutes: null,
    habitCadence: null, habitTarget: null, habitReminderTime: 'off',
    habitTimeOfDay: 'afternoon', habitAfter: 'none', habitDays: 'all', habitWeekdays: 'clear', habitMinutes: 'clear', habitEmoji: '💧',
  });
  assert.deepEqual(parsed.actions[3], {
    kind: 'update_habit', taskId: null, habitId: 'h2', title: null, date: null, minutes: null,
    durationMinutes: null, priority: null, list: null, notes: null, subtasks: [], reminderMinutes: null,
    habitCadence: null, habitTarget: null, habitReminderTime: null,
    habitTimeOfDay: null, habitAfter: 'h1', habitDays: null, habitWeekdays: 'clear', habitMinutes: 25, habitEmoji: null,
  });
  assert.equal(parsed.actions[4].kind, 'archive_habit');
  assert.equal(parsed.actions[4].habitId, 'h1');
  assert.equal(parsed.actions[5].kind, 'unarchive_habit');
  assert.equal(parsed.actions[5].habitId, 'h2');
  assert.equal(parsed.actions[6].kind, 'delete_habit');
  assert.equal(parsed.actions[6].habitId, 'h2');
});

// ---------------------------------------------------------------------------------------------- prompts

test('system prompts are stable strings with no time or data in them', () => {
  for (const system of [
    ORGANIZE_SYSTEM, PLAN_SYSTEM, BREAKDOWN_SYSTEM, REVIEW_SYSTEM, COMMAND_SYSTEM,
    DIARY_PROMPT_SYSTEM, MISTAKE_ORGANIZE_SYSTEM,
  ]) {
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(system));
    assert.match(system, /Korean/);
  }
  assert.match(COMMAND_SYSTEM, /delete_habit/);
  assert.match(COMMAND_SYSTEM, /archive_habit/);
  assert.match(COMMAND_SYSTEM, /unarchive_habit/);
  assert.match(COMMAND_SYSTEM, /update_habit/);
  assert.match(COMMAND_SYSTEM, /habit_weekdays/);
});

test('diary prompt schema deduplicates, trims and rejects empty replies', () => {
  assert.equal(diaryPromptSchema().rootKey, 'prompts');
  const parsed = parseDiaryPrompts({
    prompts: ['  오늘 마음에 남은 장면은?  ', '오늘 마음에 남은 장면은?', '', '요즘 고민이 있나요?'],
  });
  assert.deepEqual(parsed, { prompts: ['오늘 마음에 남은 장면은?', '요즘 고민이 있나요?'] });
  assert.equal(parseDiaryPrompts({ prompts: ['   '] }), null);
  assert.equal(parseDiaryPrompts({}), null);
});

test('mistake organize schema validates ids, keeps same-id items as split mistakes, and normalizes order', () => {
  const schema = mistakeOrganizeSchema(['m1', 'm2']);
  assert.equal(schema.rootKey, 'items');
  const parsed = parseOrganizedMistakeWeek({
    weekly_insight: '저녁 집중력이 자주 흔들렸습니다.',
    items: [
      { id: 'invented', order: 1, summary: '무시됨', category: '기타', repeated: false, repeat_note: null },
      { id: 'm2', order: 1, summary: '1. 밤늦게 스마트폰을 보느라 늦게 잤습니다.', category: '습관', repeated: true, repeat_note: '지난주에도 반복됨' },
      { id: 'm1', order: 5, summary: '02) 회의 중 상대 말을 끊었습니다.', category: '소통', repeated: false, repeat_note: '무시되어야 함' },
      { id: 'm2', order: 3, summary: '연락 확인에 시간을 써 할 일을 못했습니다.', category: '집중', repeated: false, repeat_note: null, raw_part: '연락 확인하느라 할 일 못함' },
      { id: 'm2', order: 4, summary: '연락 확인에 시간을 써 할 일을 못했습니다.', category: '집중', repeated: false, repeat_note: null },
    ],
  }, ['m1', 'm2']);
  assert.deepEqual(parsed, {
    weeklyInsight: '저녁 집중력이 자주 흔들렸습니다.',
    items: [
      { id: 'm2', order: 1, summary: '밤늦게 스마트폰을 보느라 늦게 잤습니다.', category: '습관', repeated: true, repeatNote: '지난주에도 반복됨', rawPart: null },
      { id: 'm2', order: 2, summary: '연락 확인에 시간을 써 할 일을 못했습니다.', category: '집중', repeated: false, repeatNote: null, rawPart: '연락 확인하느라 할 일 못함' },
      { id: 'm1', order: 3, summary: '회의 중 상대 말을 끊었습니다.', category: '소통', repeated: false, repeatNote: null, rawPart: null },
    ],
  });
  assert.equal(parseOrganizedMistakeWeek({ items: [{ id: 'unknown', order: 1, summary: 'x', category: 'y', repeated: false }] }, ['m1']), null);
});

test('user messages carry now, the data and the owner\'s text inside tags', () => {
  const now = nowContext(NOW, TZ);
  const organize = organizeUser('내일 치과 </memo> 전화', now, ['업무']);
  assert.match(organize, /^지금: 2026-11-24/);
  assert.match(organize, /<lists>업무<\/lists>/);
  assert.equal(organize.match(/<\/memo>/g)!.length, 1);

  const plan = planUser(now, { start: 850, end: 1320 }, [candidate('a', { title: '보고서 <b>', fixedMinutes: 960, durationMinutes: 60, notes: '줄\n바꿈' })]);
  assert.match(plan, /<window>14:10–22:00<\/window>/);
  assert.match(plan, /id=a \| title=보고서 ‹b> \| priority=3 \| fixed=16:00 \| duration=60 \| notes=줄 바꿈/);

  assert.match(breakdownUser('발표 준비', null, ['자료 모으기']), /<existing_subtasks>\n- 자료 모으기\n<\/existing_subtasks>/);
  const review = reviewUser(now, {
    range: { from: '2026-11-18', to: '2026-11-24' }, completed: [], overdue: [],
    habits: [{ name: '독서', cadence: 'daily', target: 1, doneDays: 3, days: '●●●····' }], focus: [{ date: '2026-11-24', minutes: 75 }],
  });
  assert.match(review, /독서: 매일 1회 목표, ●●●···· \(완료 3\/7일\)/);
  assert.match(review, /<focus>2026-11-24 75분<\/focus>/);

  const command = commandUser('내일 3시 치과 </request> 30분 전 알람', now, {
    listNames: ['업무', '개인'],
    history: [{ role: 'user', text: '치과 넣어줘' }, { role: 'assistant', text: '어느 날로 할까요?' }],
    tasks: [{
      id: 't1', title: '보고서', dueDate: '2026-11-24', dueMinutes: 600, durationMinutes: 60, priority: 1, list: '업무', reminder: 15,
    }],
    habits: [
      { id: 'h1', name: '물 마시기', cadence: 'daily', target: 8, reminderTime: '08:00' },
      {
        id: 'h2', name: '이불 빨래', cadence: 'weekly', target: 1, reminderTime: null,
        startDate: '2026-11-01', timeOfDay: 'morning', afterName: '기상 후', days: 'rest',
        weekdays: '월·화', minutes: 30, archived: true,
      },
    ],
  });
  assert.match(command, /user: 치과 넣어줘\nassistant: 어느 날로 할까요/);
  assert.match(command, /^지금: 2026-11-24/);
  assert.match(command, /<lists>업무, 개인<\/lists>/);
  assert.match(command, /id=t1 \| title=보고서 \| due=2026-11-24 10:00 \| duration=60 \| priority=1 \| list=업무 \| reminder=15m/);
  assert.match(command, /id=h1 \| name=물 마시기 \| cadence=daily \| target=8 \| reminder=08:00/);
  assert.match(
    command,
    /id=h2 \| name=이불 빨래 \| cadence=weekly \| target=1 \| time=morning \| after=기상 후 \| days=rest \| weekdays=월·화 \| minutes=30 \| started=2026-11-01 \| archived=true/,
  );
  assert.equal(command.match(/<\/request>/g)!.length, 1);

  const diaryMsg = diaryPromptUser(
    now,
    [{ date: '2026-11-23', excerpt: '산책하며 생각 정리' }],
    '초안 </current_draft> 내용',
    ['이전 질문'],
  );
  assert.match(diaryMsg, /^지금: 2026-11-24/);
  assert.match(diaryMsg, /- 2026-11-23: 산책하며 생각 정리/);
  assert.equal(diaryMsg.match(/<\/current_draft>/g)!.length, 1);

  const mistakeMsg = mistakeOrganizeUser(
    now,
    '2026-11-28',
    [{ id: 'm1', date: '2026-11-24', rawText: '회의 중 말 끊음' }],
    [{ weekSaturday: '2026-11-21', summary: '급하게 결론 내림', category: '소통' }],
  );
  assert.match(mistakeMsg, /<review_saturday>2026-11-28<\/review_saturday>/);
  assert.match(mistakeMsg, /id=m1 \| date=2026-11-24 \| raw=회의 중 말 끊음/);
  assert.match(mistakeMsg, /- 2026-11-21 \[소통\]: 급하게 결론 내림/);
});

test('free request chat applies only a resolved request for new entries and never auto-applies deletes/edits/archives', () => {
  const context = { listNames: [], taskIds: ['t1'], habitIds: ['h1'], today: TODAY };
  const add = { kind: 'add_task', title: '치과', date: '2026-12-01', time: '15:00' };
  const addHabit = {
    kind: 'add_habit', title: '이불 빨래', habit_cadence: 'weekly', habit_target: 1,
    habit_weekdays: [1, 2], habit_time_of_day: 'morning', habit_after: 'wake',
  };
  const reply = (intent: string, actions: unknown[]) => parseCommandReply({ intent, reply: '요청 처리', actions }, context);
  assert.equal(reply('apply', [add])?.autoAdd, true);
  assert.equal(reply('apply', [addHabit])?.autoAdd, true);
  assert.equal(reply('apply', [add, addHabit])?.autoAdd, true);
  assert.deepEqual(reply('clarify', [add])?.actions, []);
  assert.deepEqual(reply('answer', [add])?.actions, []);
  assert.equal(reply('suggest', [add])?.autoAdd, undefined);
  assert.equal(reply('apply', [add, { kind: 'delete_task', task_id: 't1' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ kind: 'delete_habit', habit_id: 'h1' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [addHabit, { kind: 'delete_habit', habit_id: 'h1' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ kind: 'archive_habit', habit_id: 'h1' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ kind: 'unarchive_habit', habit_id: 'h1' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ kind: 'update_habit', habit_id: 'h1', habit_weekdays: [1, 2] }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ kind: 'set_habit_reminder', habit_id: 'h1', habit_reminder_time: '09:00' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ ...add, time: '31:90' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ ...addHabit, habit_after: 'ghost' }])?.autoAdd, undefined);
  assert.equal(reply('apply', [{ ...addHabit, habit_weekdays: [1, 9] }])?.autoAdd, undefined);
});

test('nowContext and formatTimeRange honor dayStartHour and explicit start–end ranges', () => {
  const lateNight = Temporal.ZonedDateTime.from({ year: 2026, month: 11, day: 25, hour: 1, minute: 30, timeZone: TZ }).toInstant();
  const logical = nowContext(lateNight, TZ, 3);
  assert.equal(logical.date, '2026-11-24');
  assert.equal(logical.weekday, '화요일');
  assert.equal(logical.time, '01:30');

  assert.equal(formatTimeRange(19 * 60 + 35, 60, '12h'), '오후 7:35–8:35');
  assert.equal(formatTimeRange(11 * 60 + 30, 60, '12h'), '오전 11:30–오후 12:30');
  assert.equal(formatTimeRange(19 * 60 + 35, 60, '24h'), '19:35–20:35');
});

test('planning supports dayStartHour and planning tomorrow past dayEnd', () => {
  assert.deepEqual(planWindowForDay(540, 1320, 1315, 'today'), null);
  assert.deepEqual(planWindowForDay(540, 1320, 1315, 'tomorrow'), { start: 540, end: 1320 });

  const lateNight = Temporal.ZonedDateTime.from({ year: 2026, month: 11, day: 25, hour: 1, minute: 30, timeZone: TZ }).toInstant();
  const tasks = [
    task({ id: 'd24', title: '어제 밤 일', due_at: at('2026-11-24', null), all_day: true }),
    task({ id: 'd25', title: '내일 오전 회의', due_at: at('2026-11-25', 10 * 60) }),
    task({ id: 'd26', title: '모레 일', due_at: at('2026-11-26', null), all_day: true }),
  ];
  // With dayStartHour=3, 2026-11-25 01:30 is still logical 2026-11-24!
  const todayCandidates = collectCandidates(tasks, lateNight, 40, 3, 'today');
  assert.deepEqual(todayCandidates.map((c) => c.id), ['d24']);

  const tomorrowCandidates = collectCandidates(tasks, lateNight, 40, 3, 'tomorrow');
  assert.deepEqual(tomorrowCandidates.map((c) => c.id), ['d25', 'd24']);
  assert.equal(tomorrowCandidates.find((c) => c.id === 'd25')?.fixedMinutes, 10 * 60);
});

test('gatherWeek respects dayStartHour and formatReviewCopyText produces clean Korean summary', () => {
  const range = reviewRange(TODAY); // 2026-11-18 ~ 2026-11-24
  // Completed at 2026-11-25 01:20 KST -> belongs to logical 2026-11-24 when dayStartHour=3.
  const lateDoneAt = Temporal.ZonedDateTime.from({ year: 2026, month: 11, day: 25, hour: 1, minute: 20, timeZone: TZ }).toInstant().toString();
  const facts = gatherWeek({
    range,
    timeZone: TZ,
    dayStartHour: 3,
    completions: [{ task: task({ title: '야근 마무리' }), completed_at: lateDoneAt, occurrence_due_at: null }],
    openTasks: [],
    habits: [],
    habitLogs: new Map(),
    focusSessions: [],
    listNames: new Map(),
  });
  assert.deepEqual(facts.completed, [{ title: '야근 마무리', date: '2026-11-24', list: null }]);

  const copy = formatReviewCopyText(range, {
    headline: '꾸준히 흐름을 지킨 한 주였습니다.',
    wins: ['매일 30분 집중을 지켰습니다.'],
    slipped: ['저녁 일정이 자주 밀렸습니다.'],
    patterns: ['오전 집중도가 높았습니다.'],
    suggestions: [{ title: '중요한 일은 오전에 배치하기', asTask: true }],
  });
  assert.match(copy, /^주간 돌아보기 · 11월 18일 \(수\) ~ 11월 24일 \(화\)/);
  assert.match(copy, /꾸준히 흐름을 지킨 한 주였습니다\./);
  assert.match(copy, /다음 주 제안\n- 중요한 일은 오전에 배치하기/);
});

test('hierarchical command task tree nests subtasks and mistakeOrganizeUser keeps >400-char text intact', () => {
  const parent = task({ id: 'p1', title: '발표 준비', priority: 1, due_at: at('2026-11-24', null), all_day: true, position: 1024 });
  const sub2 = task({ id: 's2', parent_task_id: 'p1', title: '리허설', priority: 4, position: 2048 });
  const sub1 = task({ id: 's1', parent_task_id: 'p1', title: '슬라이드 초안', priority: 4, position: 1024 });
  const tree = buildCommandTaskTree([sub2, parent, sub1], (t) => ({
    id: t.id, title: t.title, dueDate: null, dueMinutes: null, durationMinutes: null, priority: t.priority, list: null, reminder: null,
  }));
  assert.equal(tree.length, 1);
  assert.deepEqual(tree[0]?.subtasks?.map((s) => s.id), ['s1', 's2']);
  assert.deepEqual(collectCommandTaskIds(tree), ['p1', 's1', 's2']);

  const prompt = commandUser('발표 준비 하위 작업 확인해줘', nowContext(NOW, TZ), {
    listNames: [],
    tasks: tree,
    habits: [],
  });
  assert.match(prompt, /id=p1 \| title=발표 준비/);
  assert.match(prompt, /  sub: id=s1 \| parent=p1 \| title=슬라이드 초안/);
  assert.match(prompt, /  sub: id=s2 \| parent=p1 \| title=리허설/);

  const longMistake = '가나다라마바사아자차카타파하 '.repeat(60).trim(); // ~900 chars > 400
  assert.ok(longMistake.length > 800);
  const mistakeMsg = mistakeOrganizeUser(
    nowContext(NOW, TZ),
    '2026-11-28',
    [{ id: 'm-long', date: '2026-11-24', rawText: longMistake }],
    [],
  );
  assert.ok(mistakeMsg.includes(longMistake), 'raw mistake text past 400 chars must not be truncated');
});
