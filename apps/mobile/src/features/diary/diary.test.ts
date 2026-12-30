import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { isDeviceStoreKey } from '../backup/format.ts';
import {
  addMistakeEntry,
  appendWrittenPlans,
  applyDiaryQuickInsert,
  applyOrganizedWeek,
  buildChronologicalDiaryDates,
  diaryDayInView,
  quickInsertRange,
  startDiaryWriting,
  foldEmptyDays,
  formatDaySpan,
  olderDaysToShow,
  buildReviewWeekOptions,
  buildSaturdayReviewCopyText,
  CARET_COMFORT_LINE,
  caretComfortScrollTarget,
  caretOnLastLine,
  CARET_COMFORT_SCROLL_MS,
  comfortScrollInFlight,
  DIARY_EDITOR_LINE_HEIGHT,
  diaryEditorMinHeight,
  clearDiaryOtherTexts,
  restoreDiaryOtherTexts,
  collectWrittenPlansForMemo,
  daysBetweenDates,
  deleteDiaryEntry,
  deleteMistakeEntry,
  diaryAnchorMinHeight,
  diaryLinkDate,
  diaryDatesSet,
  diaryEndRoom,
  EMPTY_MISTAKE_STATE,
  extractDiarySearchSnippet,
  FALLBACK_DIARY_PROMPTS,
  formatCurrentHHMM,
  formatDiaryDay,
  formatDiaryDividerDate,
  formatReviewWeekRange,
  formatSaturdayTitle,
  diaryWritesFit,
  MAX_DIARY_CHARS,
  insertPromptIntoContent,
  isSaturday,
  keyboardFreeListHeight,
  latestUnfinishedReview,
  linkMistakeTask,
  mistakeTask,
  markWeekOrganizeError,
  markWeekOrganizing,
  markWeekPending,
  mergeDiaryMaps,
  mergeMistakeStates,
  mistakesForWeek,
  needsSonnetOrganization,
  parseDiaryMap,
  parseMistakeStoreState,
  pickFallbackPrompts,
  planDiaryDateJump,
  priorWeekMistakeContext,
  recentDiaryThemes,
  resolveScrollTargetIndex,
  searchDiaryEntries,
  serializeDiaryMap,
  setWeeklyCommitment,
  shiftReviewWeek,
  sortedDiaryEntries,
  toggleMistakeReviewed,
  updateMistakeFixPlan,
  saveMistakeEdit,
  updateMistakeRawText,
  upsertDiaryEntry,
  weekRangeFor,
  weekReviewProgress,
  weekSaturdayFor,
} from './model.ts';
import { isDiarySection, isDiaryView, SECTION_OPTIONS, STRIP, VIEW_ORDER } from './sections.ts';

test('기록 links and remembered choices accept exactly the six section IDs in keyboard order', () => {
  assert.deepEqual(SECTION_OPTIONS.map(item => item.value), ['thought', 'rewrite', 'mistake', 'insight', 'bucket', 'note']);
  for (const { value, label } of SECTION_OPTIONS) {
    assert.ok(isDiarySection(value));
    assert.equal(isDiarySection(label), false);
  }
  for (const invalid of [undefined, null, ['bucket'], 'bucket-list', 'diary', 'Bucket', '']) {
    assert.equal(isDiarySection(invalid), false);
  }
});

test('bare thought review opens logical today, never a future or malformed date', () => {
  const link = { section: 'thought', review: '1' };
  const today = '2026-12-20';
  assert.deepEqual(diaryLinkDate(link, today), { iso: today, reviewTarget: today });
  assert.equal(diaryLinkDate({ ...link, date: '2026-12-19' }, today).reviewTarget, '2026-12-19');
  for (const date of ['', '2026-02-31', 'bad', '2026-12-21']) {
    assert.equal(diaryLinkDate({ ...link, date }, today).reviewTarget, null);
  }
  assert.equal(diaryLinkDate({ ...link, section: 'rewrite' }, today).reviewTarget, null);
  assert.equal(diaryLinkDate({}, today).iso, null);
});

const NOW_ISO = '2026-11-29T13:00:00.000Z';
const LATER_ISO = '2026-11-29T14:30:00.000Z';

// ---------------------------------------------------------------------------------------------- thought diary

test('thought diary upsert saves, updates preserving createdAt, and removes whitespace-only entries', () => {
  let map = upsertDiaryEntry({}, '2026-11-29', '오늘 문득 든 생각', NOW_ISO, '요즘 고민이 있나요?');
  assert.equal(map['2026-11-29']?.content, '오늘 문득 든 생각');
  assert.equal(map['2026-11-29']?.createdAt, NOW_ISO);
  assert.equal(map['2026-11-29']?.promptUsed, '요즘 고민이 있나요?');

  map = upsertDiaryEntry(map, '2026-11-29', '조금 더 길게 적어봤다.', LATER_ISO);
  assert.equal(map['2026-11-29']?.createdAt, NOW_ISO);
  assert.equal(map['2026-11-29']?.updatedAt, LATER_ISO);
  assert.equal(map['2026-11-29']?.promptUsed, '요즘 고민이 있나요?');

  // Clearing text removes the date entry so no empty dot remains on the calendar.
  const cleared = upsertDiaryEntry(map, '2026-11-29', '   \n  ', LATER_ISO);
  assert.equal('2026-11-29' in cleared, false);
  assert.equal(diaryDatesSet(cleared).size, 0);

  // Invalid date is ignored.
  assert.deepEqual(upsertDiaryEntry(map, 'not-a-date', 'hello', NOW_ISO), map);
});

test('thought diary sorting, searching, calendar dots, recent themes and deletion', () => {
  let map = upsertDiaryEntry({}, '2026-11-25', '회의 끝나고 산책했다.', NOW_ISO);
  map = upsertDiaryEntry(map, '2026-11-29', '오늘은 마음이 한결 가벼웠다.', NOW_ISO);
  map = upsertDiaryEntry(map, '2026-11-27', '책 읽고 생각 정리.', NOW_ISO);

  assert.deepEqual(sortedDiaryEntries(map).map((e) => e.date), ['2026-11-29', '2026-11-27', '2026-11-25']);
  assert.deepEqual([...diaryDatesSet(map)].sort(), ['2026-11-25', '2026-11-27', '2026-11-29']);
  assert.deepEqual(searchDiaryEntries(map, '산책').map((e) => e.date), ['2026-11-25']);
  assert.deepEqual(searchDiaryEntries(map, '2026-11-27').map((e) => e.date), ['2026-11-27']);
  // Text kept beside a day is found too, and shown as what matched; a match in the day itself comes first.
  const kept = { ...map, '2026-11-27': { ...map['2026-11-27'], otherTexts: ['다른 폰에서 쓴 산책 이야기'] },
    '2026-11-25': { ...map['2026-11-25'], otherTexts: ['산책 초안'] } };
  assert.deepEqual(searchDiaryEntries(kept, '산책').map((e) => [e.date, e.content]),
    [['2026-11-27', '다른 폰에서 쓴 산책 이야기'], ['2026-11-25', '회의 끝나고 산책했다.']]);
  assert.equal(kept['2026-11-27'].content, '책 읽고 생각 정리.');
  assert.deepEqual(recentDiaryThemes(map, '2026-11-29', 2).map((t) => t.date), ['2026-11-27', '2026-11-25']);

  const afterDelete = deleteDiaryEntry(map, '2026-11-27');
  assert.deepEqual(sortedDiaryEntries(afterDelete).map((e) => e.date), ['2026-11-29', '2026-11-25']);

  // Chronological infinite daily blocks flow oldest -> yesterday -> today across month/year boundaries.
  const nov29 = Temporal.PlainDate.from('2026-11-29');
  assert.deepEqual(buildChronologicalDiaryDates(nov29, 4), ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.deepEqual(
    buildChronologicalDiaryDates(Temporal.PlainDate.from('2026-01-02'), 4),
    ['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02'],
  );
  const yearStream = buildChronologicalDiaryDates(nov29, 365);
  assert.equal(yearStream.length, 365);
  assert.equal(yearStream[0], '2025-11-30');
  assert.equal(yearStream[364], '2026-11-29');
  assert.equal(daysBetweenDates(nov29, Temporal.PlainDate.from('2026-11-25')), 4);
  assert.equal(daysBetweenDates(nov29, nov29), 0);
  assert.equal(daysBetweenDates(Temporal.PlainDate.from('2026-11-25'), nov29), -4);

  assert.equal(formatDiaryDividerDate(nov29, nov29), '오늘 · 11월 29일 (일)');
  assert.equal(formatDiaryDividerDate(Temporal.PlainDate.from('2026-11-28'), nov29), '어제 · 11월 28일 (토)');
  assert.equal(formatDiaryDividerDate(Temporal.PlainDate.from('2026-11-25'), nov29), '11월 25일 (수)');
  assert.equal(formatDiaryDividerDate(Temporal.PlainDate.from('2025-12-31'), nov29), '2025년 12월 31일 (수)');
  assert.equal(formatCurrentHHMM(Temporal.Instant.from('2026-11-29T14:35:00Z'), 'Asia/Seoul'), '23:35');

  // Quick-insert tokens preserve cursor position and clean spacing for free-form cause-chain writing.
  assert.deepEqual(
    applyDiaryQuickInsert('발가락 찧음', { start: 6, end: 6 }, 'arrow'),
    { text: '발가락 찧음 -> ', cursor: 10 },
  );
  assert.deepEqual(
    applyDiaryQuickInsert('발가락 찧음 ', { start: 7, end: 7 }, 'arrow'),
    { text: '발가락 찧음 -> ', cursor: 10 },
  );
  assert.deepEqual(
    applyDiaryQuickInsert('결과: 늦게 잠', { start: 8, end: 8 }, 'nextLineArrow'),
    { text: '결과: 늦게 잠\n-> ', cursor: 12 },
  );
  assert.deepEqual(
    applyDiaryQuickInsert('', { start: 0, end: 0 }, 'timestamp', '23:35'),
    { text: '23:35\n', cursor: 6 },
  );
  assert.deepEqual(
    applyDiaryQuickInsert('아침 메모', { start: 5, end: 5 }, 'timestamp', '23:35'),
    { text: '아침 메모\n\n23:35\n', cursor: 13 },
  );
});

test('parseDiaryMap drops malformed and blank entries cleanly', () => {
  assert.deepEqual(parseDiaryMap('not json'), {});
  const parsed = parseDiaryMap(JSON.stringify({
    '2026-11-29': { content: '잘 저장된 일기', createdAt: NOW_ISO, updatedAt: LATER_ISO },
    '2026-11-28': { content: '   ' },
    'bad-key': { content: '무시됨' },
  }));
  assert.deepEqual(Object.keys(parsed), ['2026-11-29']);
  assert.equal(parsed['2026-11-29']?.content, '잘 저장된 일기');
});

test('diary date stamps, prompt insertion and fallback prompt picker', () => {
  const today = Temporal.PlainDate.from('2026-11-29'); // Sunday
  assert.equal(formatDiaryDay(today, today), '11월 29일 (일)');
  assert.equal(formatDiaryDay(today, today, false), '11월 29일');
  assert.equal(formatDiaryDay(Temporal.PlainDate.from('2025-12-31'), today), '2025년 12월 31일 (수)');

  assert.equal(insertPromptIntoContent('', '오늘 어떤 순간이 남았나요?'), 'Q. 오늘 어떤 순간이 남았나요?\n');
  assert.equal(insertPromptIntoContent('첫 줄', '두 번째 질문?'), '첫 줄\n\nQ. 두 번째 질문?\n');
  assert.equal(insertPromptIntoContent('첫 줄\n', '두 번째 질문?'), '첫 줄\n\nQ. 두 번째 질문?\n');

  const first = pickFallbackPrompts('2026-11-29-0', [], 3);
  assert.equal(first.length, 3);
  const second = pickFallbackPrompts('2026-11-29-3', first, 3);
  assert.equal(second.length, 3);
  for (const item of second) assert.equal(first.includes(item), false);
});

// ---------------------------------------------------------------------------------------------- mistake note (Dale Carnegie cycle)

test('weekSaturdayFor maps every Sun–Sat day to the cycle Saturday review date', () => {
  // 2026-11-29 is Sunday → Saturday review is 2026-12-05
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-11-29')).toString(), '2026-12-05'); // Sun
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-11-30')).toString(), '2026-12-05'); // Mon
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-12-01')).toString(), '2026-12-05'); // Tue
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-12-02')).toString(), '2026-12-05'); // Wed
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-12-03')).toString(), '2026-12-05'); // Thu
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-12-04')).toString(), '2026-12-05'); // Fri
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-12-05')).toString(), '2026-12-05'); // Sat

  // Previous Saturday 2026-11-28 stays 2026-11-28
  assert.equal(weekSaturdayFor(Temporal.PlainDate.from('2026-11-28')).toString(), '2026-11-28');
  assert.equal(isSaturday(Temporal.PlainDate.from('2026-11-28')), true);
  assert.equal(isSaturday(Temporal.PlainDate.from('2026-11-29')), false);

  const range = weekRangeFor(Temporal.PlainDate.from('2026-12-05'));
  assert.equal(range.start.toString(), '2026-11-29');
  assert.equal(range.end.toString(), '2026-12-05');
  assert.equal(formatReviewWeekRange(range.end), '11월 29일 ~ 12월 5일');
  assert.equal(formatSaturdayTitle(range.end, Temporal.PlainDate.from('2026-11-29')), '12월 5일 (토)');
  assert.equal(shiftReviewWeek(range.end, -1).toString(), '2026-11-28');
});

test('unfinished reviews exclude empty weeks, commitments alone, completed weeks and current or future entries', () => {
  const current = Temporal.PlainDate.from('2026-12-05');
  const find = (state: typeof EMPTY_MISTAKE_STATE) => latestUnfinishedReview(buildReviewWeekOptions(state, current), current);
  assert.equal(find(EMPTY_MISTAKE_STATE), null);
  let state = setWeeklyCommitment(EMPTY_MISTAKE_STATE, '2026-11-28', '미리 준비하기', NOW_ISO);
  assert.equal(find(state), null);
  state = addMistakeEntry(state, { id: 'past', date: '2026-11-24', rawText: '지각', nowIso: NOW_ISO });
  state = toggleMistakeReviewed(state, 'past', LATER_ISO);
  assert.equal(find(state), null);
  state = addMistakeEntry(state, { id: 'current', date: '2026-11-29', rawText: '지각', nowIso: NOW_ISO });
  assert.equal(find(state), null);
  state = addMistakeEntry(state, { id: 'future', date: '2026-12-06', rawText: '지각', nowIso: NOW_ISO });
  assert.equal(find(state), null);
});

test('unfinished reviews count only unchecked entries and advance to the next week across New Year', () => {
  const current = Temporal.PlainDate.from('2027-01-02');
  let state = EMPTY_MISTAKE_STATE;
  for (const date of ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-13']) {
    state = addMistakeEntry(state, { id: date, date, rawText: '지각', nowIso: NOW_ISO });
  }
  const find = () => latestUnfinishedReview(buildReviewWeekOptions(state, current), current);
  state = toggleMistakeReviewed(state, '2026-12-20', LATER_ISO);
  assert.deepEqual(find(), { weekSaturday: '2026-12-26', remaining: 2 });
  state = toggleMistakeReviewed(state, '2026-12-21', LATER_ISO);
  state = toggleMistakeReviewed(state, '2026-12-22', LATER_ISO);
  assert.deepEqual(find(), { weekSaturday: '2026-12-19', remaining: 1 });
});

test('unfinished review lookback includes eight weeks ago but ignores earlier picker history', () => {
  const current = Temporal.PlainDate.from('2026-12-05');
  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'old', date: '2026-10-03', rawText: '지각', nowIso: NOW_ISO });
  assert.equal(latestUnfinishedReview(buildReviewWeekOptions(state, current), current), null);
  state = addMistakeEntry(state, { id: 'edge', date: '2026-10-10', rawText: '지각', nowIso: NOW_ISO });
  assert.deepEqual(latestUnfinishedReview(buildReviewWeekOptions(state, current), current),
    { weekSaturday: '2026-10-10', remaining: 1 });
});

test('mistake lifecycle: Sun–Fri capture, Sonnet organization ordering, Saturday fix plans, and repeat context', () => {
  // Prior week mistake (2026-11-28 Saturday cycle)
  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, {
    id: 'm-prev', date: '2026-11-24', rawText: '밤에 유튜브 보다가 늦게 잠듦', nowIso: '2026-11-24T14:00:00Z',
  });
  state = applyOrganizedWeek(state, '2026-11-28', {
    weeklyInsight: '수면 리듬이 자주 흔들렸습니다.',
    items: [{
      id: 'm-prev', order: 1, summary: '밤늦게 영상을 보느라 취침 시간을 놓쳤습니다.', category: '습관', repeated: false, repeatNote: null,
    }],
  }, '2026-11-24T14:01:00Z');

  // Current week mistakes (2026-12-05 Saturday cycle)
  state = addMistakeEntry(state, {
    id: 'm-1', date: '2026-11-30', rawText: '회의에서 상대 말을 끝까지 안 듣고 끊음', nowIso: '2026-11-30T09:00:00Z',
  });
  state = addMistakeEntry(state, {
    id: 'm-2', date: '2026-12-02', rawText: '또 쇼츠 보다가 새벽 2시에 잠', nowIso: '2026-12-02T15:00:00Z',
  });
  state = addMistakeEntry(state, {
    id: 'm-3', date: '2026-12-04', rawText: '메일 첨부파일 빠뜨리고 발송', nowIso: '2026-12-04T08:00:00Z',
  });

  const prior = priorWeekMistakeContext(state, '2026-12-05');
  assert.equal(prior.length, 1);
  assert.equal(prior[0]?.weekSaturday, '2026-11-28');
  assert.equal(prior[0]?.category, '습관');

  assert.equal(needsSonnetOrganization(mistakesForWeek(state, '2026-12-05')), true);
  state = markWeekOrganizing(state, '2026-12-05');
  assert.equal(mistakesForWeek(state, '2026-12-05').every((e) => e.aiStatus === 'organizing'), true);

  // Even if Sonnet omits m-3 defensively, applyOrganizedWeek preserves every entry with contiguous 1..3 numbering.
  state = applyOrganizedWeek(state, '2026-12-05', {
    weeklyInsight: '피로가 쌓인 저녁에 수면 습관이 반복해서 무너졌습니다.',
    items: [
      { id: 'm-2', order: 1, summary: '밤늦게 쇼츠를 보느라 새벽 2시까지 잠들지 못했습니다.', category: '습관', repeated: true, repeatNote: '지난주에도 야간 영상 시청으로 취침이 밀렸습니다.' },
      { id: 'm-1', order: 2, summary: '회의 중 상대방 말을 끝까지 듣지 않고 끊었습니다.', category: '소통', repeated: false, repeatNote: null },
    ],
  }, '2026-12-04T08:05:00Z');

  const ordered = mistakesForWeek(state, '2026-12-05');
  assert.deepEqual(ordered.map((e) => [e.id, e.aiOrder]), [['m-2', 1], ['m-1', 2], ['m-3', 3]]);
  assert.equal(ordered[0]?.aiRepeated, true);
  assert.equal(ordered[0]?.aiRepeatNote, '지난주에도 야간 영상 시청으로 취침이 밀렸습니다.');
  assert.equal(ordered[2]?.aiSummary, '메일 첨부파일 빠뜨리고 발송');
  assert.equal(state.reviews['2026-12-05']?.weeklyInsight, '피로가 쌓인 저녁에 수면 습관이 반복해서 무너졌습니다.');
  assert.equal(needsSonnetOrganization(ordered), false);

  // Saturday reflection: fix plans, checkboxes, and weekly commitment.
  state = updateMistakeFixPlan(state, 'm-2', '밤 11시 반에는 충전기를 책상 위에 두기', LATER_ISO);
  state = toggleMistakeReviewed(state, 'm-2', LATER_ISO);
  state = setWeeklyCommitment(state, '2026-12-05', '잠들기 전 침대에 폰을 들고 가지 않기', LATER_ISO);

  const afterReview = mistakesForWeek(state, '2026-12-05');
  assert.deepEqual(weekReviewProgress(afterReview), { total: 3, reviewed: 1 });
  const copy = buildSaturdayReviewCopyText(Temporal.PlainDate.from('2026-12-05'), afterReview, state.reviews['2026-12-05']);
  assert.match(copy, /^1\. \[반복\] 밤늦게 쇼츠를 보느라 새벽 2시까지 잠들지 못했습니다\. ✓/m);
  assert.match(copy, /↳ 반복: 지난주에도 야간 영상 시청으로 취침이 밀렸습니다\./);
  assert.match(copy, /^2\. 회의 중 상대방 말을 끝까지 듣지 않고 끊었습니다\./m);
  assert.match(copy, /고칠 점: 밤 11시 반에는 충전기를 책상 위에 두기/);
  assert.match(copy, /다음 주 다짐: 잠들기 전 침대에 폰을 들고 가지 않기/);

  // Editing rawText marks the entry pending again for Sonnet.
  state = updateMistakeRawText(state, 'm-1', '회의에서 급하게 말 끊음', LATER_ISO);
  assert.equal(needsSonnetOrganization(mistakesForWeek(state, '2026-12-05')), true);

  // Deleting removes cleanly; deleting the final entry clears stale weeklyInsight while keeping weeklyCommitment.
  state = deleteMistakeEntry(state, 'm-3');
  assert.equal(mistakesForWeek(state, '2026-12-05').length, 2);
  assert.ok(state.reviews['2026-12-05']?.weeklyInsight);
  state = deleteMistakeEntry(deleteMistakeEntry(state, 'm-1'), 'm-2');
  assert.equal(mistakesForWeek(state, '2026-12-05').length, 0);
  assert.equal(state.reviews['2026-12-05']?.weeklyInsight, null);
  assert.equal(state.reviews['2026-12-05']?.weeklyCommitment, '잠들기 전 침대에 폰을 들고 가지 않기');
});

test('promoting a plan twice creates one task, with no diary text, and a reversible link survives restore', () => {
  const id = '747a26fc-73e0-4393-a912-9a1c1cdba90e';
  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'a', date: '2026-12-01', rawText: '비밀 원문', nowIso: NOW_ISO });
  assert.equal(mistakeTask(state.entries[0]), null);
  state = updateMistakeFixPlan(state, 'a', '  한 번 더 듣기 ', NOW_ISO);
  assert.deepEqual(mistakeTask(state.entries[0]), { kind: 'create', title: '한 번 더 듣기' });
  state = linkMistakeTask(state, 'a', id, undefined, LATER_ISO);
  assert.deepEqual(mistakeTask(state.entries[0]), { kind: 'open', id });
  assert.equal(linkMistakeTask(state, 'a', 'other', undefined, LATER_ISO), state);
  state = parseMistakeStoreState(JSON.stringify(state));
  assert.deepEqual(mistakeTask(state.entries[0]), { kind: 'open', id });
  assert.equal(linkMistakeTask(state, 'a', undefined, 'stale-undo', LATER_ISO), state);
  state = linkMistakeTask(state, 'a', undefined, id, LATER_ISO);
  state = updateMistakeFixPlan(state, 'a', '길'.repeat(498) + '🌱계속', LATER_ISO);
  assert.deepEqual(mistakeTask(state.entries[0]), { kind: 'create', title: '길'.repeat(498) + '…' });
  assert.equal(state.entries[0].rawText, '비밀 원문');
  assert.ok(state.entries[0].fixPlan.endsWith('🌱계속'));
});

test('parseMistakeStoreState recovers interrupted organizing status and markWeekPending/Error handle states cleanly', () => {
  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'a', date: '2026-12-01', rawText: '실수 A', nowIso: NOW_ISO });
  state = markWeekOrganizing(state, '2026-12-05');
  const recovered = parseMistakeStoreState(JSON.stringify(state));
  assert.equal(recovered.entries[0]?.aiStatus, 'pending');

  const cancelled = markWeekPending(state, '2026-12-05');
  assert.equal(cancelled.entries[0]?.aiStatus, 'pending');

  const errored = markWeekOrganizeError(state, '2026-12-05');
  assert.equal(errored.entries[0]?.aiStatus, 'error');
});

test('applyOrganizedWeek with sentRawById never stamps concurrently added or edited mistakes as done', () => {
  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'm1', date: '2026-11-30', rawText: '원래 실수', nowIso: NOW_ISO });
  const sentRawById = new Map([['m1', '원래 실수']]);

  // While Sonnet is in flight, the owner edits m1 and adds m2.
  state = updateMistakeRawText(state, 'm1', '수정된 실수', LATER_ISO);
  state = addMistakeEntry(state, { id: 'm2', date: '2026-12-01', rawText: '새로 추가한 실수', nowIso: LATER_ISO });

  state = applyOrganizedWeek(state, '2026-12-05', {
    weeklyInsight: '이전 기준 요약',
    items: [{ id: 'm1', order: 1, summary: '오래된 요약', category: '업무', repeated: false, repeatNote: null }],
  }, LATER_ISO, sentRawById);

  const byId = new Map(mistakesForWeek(state, '2026-12-05').map((e) => [e.id, e]));
  assert.equal(byId.get('m1')?.aiStatus, 'pending');
  assert.equal(byId.get('m1')?.aiSummary, null);
  assert.equal(byId.get('m2')?.aiStatus, 'pending');
  assert.equal(byId.get('m2')?.aiSummary, null);
});

test('applyOrganizedWeek splits one raw note holding two mistakes into two numbered entries', () => {
  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, {
    id: 'm1', date: '2026-11-30', rawText: '추운 데서 자서 잠 설침. 인스타 연락 기다리느라 할 일 못함', nowIso: NOW_ISO,
  });
  state = updateMistakeFixPlan(state, 'm1', '전기장판 켜기', NOW_ISO);
  state = addMistakeEntry(state, { id: 'm2', date: '2026-12-01', rawText: '약속에 늦음', nowIso: NOW_ISO });
  const organized = {
    weeklyInsight: null,
    items: [
      { id: 'm1', order: 1, summary: '추운 방에서 자 잠을 설쳤습니다.', category: '건강', repeated: false, repeatNote: null, rawPart: '추운 데서 자서 잠 설침' },
      { id: 'm1', order: 2, summary: '연락을 기다리느라 할 일을 하지 못했습니다.', category: '집중', repeated: false, repeatNote: null, rawPart: '인스타 연락 기다리느라 할 일 못함' },
      { id: 'm2', order: 3, summary: '약속에 늦었습니다.', category: '약속', repeated: false, repeatNote: null, rawPart: '약속에 늦음' },
    ],
  };
  state = applyOrganizedWeek(state, '2026-12-05', organized, LATER_ISO, new Map(state.entries.map((e) => [e.id, e.rawText])));
  const week = mistakesForWeek(state, '2026-12-05');
  assert.deepEqual(week.map((e) => [e.id, e.aiOrder, e.aiRawPart ?? e.rawText, e.fixPlan]), [
    ['m1', 1, '추운 데서 자서 잠 설침', '전기장판 켜기'],
    ['m1~2', 2, '인스타 연락 기다리느라 할 일 못함', ''],
    ['m2', 3, '약속에 늦음', ''],
  ]);
  assert.equal(week.every((e) => e.aiStatus === 'done'), true);
  const restored = parseMistakeStoreState(JSON.stringify(state));
  assert.equal(restored.entries.length, 3);
  for (const item of restored.entries.filter(e => e.id.startsWith('m1'))) {
    assert.equal(item.rawText, '추운 데서 자서 잠 설침. 인스타 연락 기다리느라 할 일 못함');
    assert.equal(item.aiRawPart, week.find(e => e.id === item.id)?.aiRawPart);
  }
  assert.equal(updateMistakeRawText(restored, 'm1', '수정', LATER_ISO).entries.find(e => e.id === 'm1')?.aiRawPart, undefined);
});

test('pickFallbackPrompts always returns distinct prompts even when remaining pool size is 5 or 10', () => {
  for (const excludeCount of [0, 5, 14, 19, 21]) {
    const picked = pickFallbackPrompts(`seed-${excludeCount}`, FALLBACK_DIARY_PROMPTS.slice(0, excludeCount), 3);
    assert.equal(picked.length, 3);
    assert.equal(new Set(picked).size, 3, `duplicates for excludeCount=${excludeCount}`);
  }
});

test('cold-start hydration mergers preserve prior entries alongside early writes', () => {
  const storedDiary = upsertDiaryEntry({}, '2026-11-28', '어제 일기', NOW_ISO);
  const earlyDiary = upsertDiaryEntry({}, '2026-11-29', '오늘 새 일기', LATER_ISO);
  const mergedDiary = mergeDiaryMaps(storedDiary, earlyDiary);
  assert.deepEqual(Object.keys(mergedDiary).sort(), ['2026-11-28', '2026-11-29']);

  const storedMistakes = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'old', date: '2026-11-24', rawText: '이전 실수', nowIso: NOW_ISO });
  const earlyMistakes = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'new', date: '2026-11-29', rawText: '새 실수', nowIso: LATER_ISO });
  const mergedMistakes = mergeMistakeStates(storedMistakes, earlyMistakes);
  assert.deepEqual(mergedMistakes.entries.map((e) => e.id).sort(), ['new', 'old']);
});

test('text saved for a day before the diary was read keeps the text that was already stored for it', () => {
  const day = '2026-11-29';
  const stored = { [day]: { ...upsertDiaryEntry({}, day, '아침에 쓴 긴 글', NOW_ISO)[day], otherTexts: ['다른 기기의 글'] } };
  const early = upsertDiaryEntry({}, day, '09:10 ', LATER_ISO);
  const merged = mergeDiaryMaps(stored, early)[day];
  assert.equal(merged.content, early[day].content);
  assert.equal(merged.createdAt, NOW_ISO);
  assert.equal(merged.updatedAt, LATER_ISO);
  assert.deepEqual(merged.otherTexts, ['다른 기기의 글', '아침에 쓴 긴 글']);
  // The same text, or nothing stored, leaves no copy.
  assert.deepEqual(mergeDiaryMaps(early, early), early);
  const blank = { [day]: { ...stored[day], content: '', otherTexts: [early[day].content] } };
  assert.equal(mergeDiaryMaps(blank, early)[day].otherTexts, undefined);
});

test('diary and mistake storage keys are automatically included in Dayframe device backups', () => {
  assert.equal(isDeviceStoreKey('dayframe-diary-entries-v1'), true);
  assert.equal(isDeviceStoreKey('dayframe-diary-rewrites-v1'), true);
  assert.equal(isDeviceStoreKey('dayframe-mistake-notes-v1'), true);
});

test('the shared memo copies only written fix plans and a repeat adds nothing', () => {
  const entries = [{ fixPlan: ' ', aiSummary: '추측' }, { fixPlan: '확인하기\n기록하기' }];
  const result = appendWrittenPlans('내 메모', entries);
  assert.equal(result.memo, '내 메모\n확인하기\n기록하기');
  assert.equal(appendWrittenPlans(result.memo, entries).added, 0);
  assert.deepEqual(appendWrittenPlans('내 메모', entries.slice(0,1)), { memo: '내 메모', added: 0, hasPlans: false });
});

test('collectWrittenPlansForMemo keeps only written fix plans with their exact 1-based list numbers', () => {
  const entries = [
    { fixPlan: '', aiSummary: '첫 번째 실수', rawText: '원문 1' },
    { fixPlan: '  ', aiSummary: null, rawText: '원문 2' },
    { fixPlan: '', aiSummary: '세 번째 실수', rawText: '원문 3' },
    { fixPlan: '반납 전 미리 충전하기', aiSummary: '충전을 깜빡함', rawText: '충전 안 함' },
    { fixPlan: '4번과 같음', aiSummary: '배터리 방전', rawText: '방전' },
    { fixPlan: '4번과 같음', aiSummary: null, rawText: '또 충전 잊음' },
  ];
  assert.deepEqual(collectWrittenPlansForMemo(entries), [
    { number: 4, fixPlan: '반납 전 미리 충전하기', mistakeContext: '충전을 깜빡함' },
    { number: 5, fixPlan: '4번과 같음', mistakeContext: '배터리 방전' },
    { number: 6, fixPlan: '4번과 같음', mistakeContext: '또 충전 잊음' },
  ]);
});

test('cached diary encoding follows edits, deletes and alternate text without changing disk format', () => {
  const first = upsertDiaryEntry({}, '2026-11-28', '한글 "메모"\n둘째 줄', NOW_ISO);
  const both = upsertDiaryEntry(first, '2026-11-29', '둘째 날', NOW_ISO);
  const edited = upsertDiaryEntry(both, '2026-11-29', '수정', LATER_ISO);
  const merged = { ...edited, '2026-11-29': { ...edited['2026-11-29'], otherTexts: ['다른 기기'] } };
  for (const map of [first, both, edited, merged, deleteDiaryEntry(merged, '2026-11-28'), {}]) {
    assert.equal(serializeDiaryMap(map), JSON.stringify(map));
  }
});

test('관찰일기 list height ignores the keyboard: shrinks only with the keyboard down, grows any time', () => {
  assert.equal(keyboardFreeListHeight(0, 640, false), 640);
  assert.equal(keyboardFreeListHeight(0, 340, true), 340, 'first measure with the keyboard up has nothing better');
  assert.equal(keyboardFreeListHeight(640, 340, true), 640, 'keyboard up: keep the keyboard-free height');
  assert.equal(keyboardFreeListHeight(640, 700, true), 700, 'a taller frame is taken even with the keyboard up');
  assert.equal(keyboardFreeListHeight(640, 600, false), 600, 'keyboard down: a smaller frame is real');
  assert.equal(keyboardFreeListHeight(640, 641.5, false), 640, 'layout noise ignored');
  assert.equal(keyboardFreeListHeight(640, 0, false), 640);
  assert.equal(keyboardFreeListHeight(640, Number.NaN, false), 640);
  assert.equal(diaryAnchorMinHeight(640, 16), 624);
  assert.equal(diaryAnchorMinHeight(150, 16), 200);
  assert.equal(diaryAnchorMinHeight(0, 16), undefined);
});

/**
 * Replays one keyboard cycle on the 관찰일기 list the way Android lays it out: the frame changes first (KeyboardAvoidingView
 * padding, applied natively and clamped by ReactScrollView at once), today's block follows a frame later (JS onLayout
 * → state). Returns the scroll offset after the keyboard is gone.
 */
function replayKeyboardCycle(
  sizeFrom: (previous: number, measured: number, keyboardVisible: boolean) => number,
  textHeight = 0,
) {
  const older = 900; // previous days above today
  const viewport = 640;
  const keyboard = 300;
  const bottomPadding = 16;
  const header = 60; // today's divider and paddings above its editor
  // Today's block: at least the anchor height; a long entry grows it by its text plus the scroll-past-end room.
  const block = (sized: number) => Math.max(diaryAnchorMinHeight(sized, bottomPadding) ?? 0, header + textHeight + diaryEndRoom(sized));
  const content = (sized: number) => older + block(sized) + bottomPadding;
  const caretBottom = older + header + textHeight;
  const clamp = (offset: number, contentHeight: number, frame: number) => Math.min(offset, Math.max(0, contentHeight - frame));
  const comfort = (offset: number, sized: number, frame: number) =>
    caretComfortScrollTarget({ caretBottom, scrollOffset: offset, viewportHeight: frame, contentHeight: content(sized) }) ?? offset;

  let sized = sizeFrom(0, viewport, false);
  // Writing today: the end of the content, or for a long entry its last line on the comfort line.
  let offset = comfort(content(sized) - viewport, sized, viewport);
  const start = offset;
  // Keyboard up: the frame shrinks, Android scrolls the focused editor's top to the top of the list (a few dp).
  offset = clamp(offset + 40, content(sized), viewport - keyboard);
  sized = sizeFrom(sized, viewport - keyboard, true);
  offset = clamp(offset, content(sized), viewport - keyboard);
  offset = comfort(offset, sized, viewport - keyboard);
  const caretWithKeyboard = caretBottom - offset;
  // Keyboard down: the frame grows back before today's block is resized.
  offset = clamp(offset, content(sized), viewport);
  sized = sizeFrom(sized, viewport, false);
  offset = clamp(offset, content(sized), viewport);
  return { start, offset, keyboard, older, viewport, caretWithKeyboard, caretAfter: caretBottom - offset };
}

test('closing the keyboard leaves 관찰일기 where it was instead of pulling the previous days down', () => {
  const followFrame = replayKeyboardCycle((_previous, measured) => measured);
  assert.equal(followFrame.offset, followFrame.start - followFrame.keyboard, 'the old sizing dropped the list by the keyboard');
  const fixed = replayKeyboardCycle(keyboardFreeListHeight);
  assert.equal(fixed.offset, fixed.start);
});

test('a long entry keeps its last line on the comfort line through a keyboard cycle, previous days stay out', () => {
  for (const textHeight of [400, 900, 3000]) {
    const run = replayKeyboardCycle(keyboardFreeListHeight, textHeight);
    const visibleWithKeyboard = run.viewport - run.keyboard;
    assert.ok(run.caretWithKeyboard <= visibleWithKeyboard * CARET_COMFORT_LINE + 2, `caret above the keyboard's comfort line (${textHeight})`);
    assert.ok(run.caretAfter <= run.viewport * CARET_COMFORT_LINE + 2, `caret no lower than the comfort line after (${textHeight})`);
    assert.ok(run.offset >= run.older, `today's divider is still at or above the top (${textHeight})`);
    assert.ok(run.caretAfter > 0, 'the caret line stays on screen');
  }
});

test('caret comfort: only lines below the comfort line are pulled up, to exactly that line', () => {
  const base = { scrollOffset: 1000, viewportHeight: 600, contentHeight: 5000 };
  // Comfort line at 60 % of 600 = 360 below the top of the list.
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 200 }), null, 'short entry / caret high: no move');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 360 }), null, 'on the line: no move');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 362 }), null, 'within 2 dp: no move');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 388 }), 1028, 'a new line: one line of scroll');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 590 }), 1230, 'last visible line comes up to 60 %');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 590, contentHeight: 1700 }), 1100, 'never past the end');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 590, contentHeight: 1500 }), null, 'never backwards');
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: 1000 + 500, viewportHeight: 0 }), null);
  assert.equal(caretComfortScrollTarget({ ...base, caretBottom: Number.NaN }), null);
  // The soft keyboard leaves 300 dp: the comfort line is 180 dp down.
  assert.equal(caretComfortScrollTarget({ ...base, viewportHeight: 300, caretBottom: 1000 + 290 }), 1110);
});

test('caret on the last line and the scroll-past-end room', () => {
  assert.equal(caretOnLastLine('가나다', 3), true);
  assert.equal(caretOnLastLine('가나다', 1), true, 'inside the last line');
  assert.equal(caretOnLastLine('첫 줄\n둘째 줄', 2), false, 'earlier line: left alone');
  assert.equal(caretOnLastLine('첫 줄\n', 3), false, 'before a trailing newline');
  assert.equal(caretOnLastLine('첫 줄\n', 4), true, 'the empty line after a newline');
  assert.equal(caretOnLastLine('', 0), true);
  assert.equal(diaryEndRoom(640), 256);
  assert.equal(diaryEndRoom(0), 0);

  // Soft-wrapped paragraph: editing an earlier visual line does not misfire as the last line.
  const wrappedKorean = '오늘은 긴 문단을 한 줄로 이어서 써 보고 있다. 화면 폭이 좁으면 여러 줄로 접히기 때문에 앞쪽 글자를 고칠 때는 마지막 줄로 취급하면 안 된다.';
  assert.equal(caretOnLastLine(wrappedKorean, 5, 320), false);
  assert.equal(caretOnLastLine(wrappedKorean, wrappedKorean.length, 320), true);
  assert.equal(caretOnLastLine(wrappedKorean, wrappedKorean.length - 3, 320), true);
});

test('에일리 diary writes are refused as a whole when one would be cut', () => {
  const map = upsertDiaryEntry({}, '2026-11-29', '가'.repeat(MAX_DIARY_CHARS - 10), NOW_ISO);
  const write = (diaryContent: string, diaryDate: string | null = null, diaryMode: string | null = 'append') => ({ kind: 'add_diary', diaryContent, diaryDate, diaryMode });
  assert.equal(diaryWritesFit(map, [write('여덟 글자예요!')], '2026-11-29'), true);
  assert.equal(diaryWritesFit(map, [write('아홉 글자입니다!')], '2026-11-29'), false);
  assert.equal(diaryWritesFit(map, [write('네 글자'), write('네 글자')], '2026-11-29'), false);
  assert.equal(diaryWritesFit(map, [write('다른 날의 긴 글이에요', '2026-11-28'), write('새로 쓴 글', null, 'replace')], '2026-11-29'), true);
});

test('clearing a conflicted diary preserves otherTexts until explicitly dismissed', () => {
  const base = upsertDiaryEntry({}, '2026-11-29', '원래 글', NOW_ISO);
  const conflicted = {
    ...base,
    '2026-11-29': { ...base['2026-11-29']!, otherTexts: ['다른 기기에서 쓴 글'] },
  };
  const cleared = upsertDiaryEntry(conflicted, '2026-11-29', '   ', LATER_ISO);
  assert.equal(cleared['2026-11-29']?.content, '');
  assert.deepEqual(cleared['2026-11-29']?.otherTexts, ['다른 기기에서 쓴 글']);
  assert.equal(diaryDatesSet(cleared).has('2026-11-29'), true);

  // Survives JSON round-trip via parseDiaryMap.
  const roundTripped = parseDiaryMap(serializeDiaryMap(cleared));
  assert.equal(roundTripped['2026-11-29']?.content, '');
  assert.deepEqual(roundTripped['2026-11-29']?.otherTexts, ['다른 기기에서 쓴 글']);

  // Once conflict copies are dismissed and content is empty, the entry is removed cleanly.
  const dismissed = clearDiaryOtherTexts(roundTripped, '2026-11-29');
  assert.equal('2026-11-29' in dismissed, false);
  assert.equal(diaryDatesSet(dismissed).size, 0);
});

test('undoing a dismissed copy brings it back beside what the day holds by now', () => {
  const date = '2026-11-29';
  const base = upsertDiaryEntry({}, date, '원래 글', NOW_ISO);
  const before = { ...base[date]!, otherTexts: ['가', '나', '다'] };
  const one = clearDiaryOtherTexts({ [date]: before }, date, 1);
  assert.deepEqual(restoreDiaryOtherTexts(one, before, ['나'])[date], before);

  // Written on and synced in the meantime: neither the new text nor the newly arrived copy is touched.
  const later = { [date]: { ...upsertDiaryEntry(one, date, '고친 글', LATER_ISO)[date]!, otherTexts: ['다', '라'] } };
  const restored = restoreDiaryOtherTexts(later, before, ['나'])[date]!;
  assert.equal(restored.content, '고친 글');
  assert.deepEqual(restored.otherTexts, ['나', '다', '라']);

  // A day of copies only left the map with them; its deleted text does not return.
  const onlyCopies = { ...before, content: '' };
  const gone = clearDiaryOtherTexts({ [date]: onlyCopies }, date);
  assert.equal(date in gone, false);
  assert.deepEqual(restoreDiaryOtherTexts(gone, onlyCopies, onlyCopies.otherTexts)[date], onlyCopies);
});

test('diary date jump planning, scroll index recovery, search snippet, and bullet quick-insert', () => {
  const today = Temporal.PlainDate.from('2026-11-29');
  const bounds = { initialDays: 14, pageSize: 14, maxInlineExpandDays: 60, maxStreamDays: 365 };

  // Within initial 14-day window: stays on today stream.
  assert.deepEqual(planDiaryDateJump('2026-11-25', today, null, 14, bounds), {
    streamBottomIso: null, loadedDays: 14, toEnd: false,
  });
  // Outside initial window but within inline expand (<= 60 days): expands loadedDays.
  assert.deepEqual(planDiaryDateJump('2026-10-20', today, null, 14, bounds), {
    streamBottomIso: null, loadedDays: 54, toEnd: false,
  });
  // Far past (> 60 days): anchors stream cleanly at target date.
  assert.deepEqual(planDiaryDateJump('2025-05-10', today, null, 14, bounds), {
    streamBottomIso: '2025-05-10', loadedDays: 14, toEnd: true,
  });
  // Returning to today from a far-past anchor resets to today stream.
  assert.deepEqual(planDiaryDateJump('2026-11-29', today, '2025-05-10', 14, bounds), {
    streamBottomIso: null, loadedDays: 14, toEnd: true,
  });

  // Scroll recovery resolves by target ISO even when 14 older days were prepended mid-scroll.
  const prepended = buildChronologicalDiaryDates(today, 28);
  assert.equal(resolveScrollTargetIndex(prepended, '2026-11-20', 4, 14), prepended.indexOf('2026-11-20'));
  assert.equal(resolveScrollTargetIndex(prepended, null, 4, 14), 18);
  assert.equal(resolveScrollTargetIndex(prepended, null, 100, 0), 27);

  // Search snippet highlights matched term with surrounding context.
  const snippet = extractDiarySearchSnippet('아침에 일어나서 오래 산책을 하고 돌아와서 커피를 내렸다. 기분이 좋았다.', '산책', 40);
  assert.equal(snippet.match, '산책');
  assert.ok(snippet.before.includes('오래'));
  assert.ok(snippet.after.includes('커피'));

  // Bullet quick-insert adds '- ' cleanly at start of line or on a new line.
  assert.deepEqual(applyDiaryQuickInsert('', { start: 0, end: 0 }, 'bullet'), { text: '- ', cursor: 2 });
  assert.deepEqual(applyDiaryQuickInsert('첫 항목', { start: 4, end: 4 }, 'bullet'), { text: '첫 항목\n- ', cursor: 7 });
  assert.deepEqual(applyDiaryQuickInsert('첫 항목\n', { start: 5, end: 5 }, 'bullet'), { text: '첫 항목\n- ', cursor: 7 });
});

test('applyOrganizedWeek preserves >400-char raw mistake text when splitting and builds week picker options', () => {
  const partA = '첫 번째 긴 실수 설명입니다. '.repeat(20).trim(); // >300 chars
  const partB = '두 번째 긴 실수 설명입니다. '.repeat(20).trim(); // >300 chars
  const fullRaw = `${partA} / ${partB}`;
  assert.ok(fullRaw.length > 600);

  let state = addMistakeEntry(EMPTY_MISTAKE_STATE, { id: 'long1', date: '2026-11-30', rawText: fullRaw, nowIso: NOW_ISO });
  // Case 1: AI returns truncated rawPart slices (< half of original) -> original fullRaw is preserved on primary split.
  const truncatedResult = applyOrganizedWeek(state, '2026-12-05', {
    weeklyInsight: null,
    items: [
      { id: 'long1', order: 1, summary: '첫 실수 요약', category: '습관', repeated: false, repeatNote: null, rawPart: partA.slice(0, 120) },
      { id: 'long1', order: 2, summary: '둘 실수 요약', category: '집중', repeated: false, repeatNote: null, rawPart: partB.slice(0, 120) },
    ],
  }, LATER_ISO, new Map([['long1', fullRaw]]));
  const kept = mistakesForWeek(truncatedResult, '2026-12-05');
  assert.equal(kept.length, 2);
  assert.equal(kept[0]?.rawText, fullRaw);
  assert.equal(kept[1]?.rawText, fullRaw);
  assert.equal(kept[1]?.aiRawPart, partB.slice(0, 120));

  // Case 2: AI returns full rawParts -> each split gets its full text (>400 chars intact).
  const fullSplit = applyOrganizedWeek(state, '2026-12-05', {
    weeklyInsight: null,
    items: [
      { id: 'long1', order: 1, summary: '첫 실수 요약', category: '습관', repeated: false, repeatNote: null, rawPart: partA },
      { id: 'long1', order: 2, summary: '둘 실수 요약', category: '집중', repeated: false, repeatNote: null, rawPart: partB },
    ],
  }, LATER_ISO, new Map([['long1', fullRaw]]));
  const splitWeek = mistakesForWeek(fullSplit, '2026-12-05');
  assert.deepEqual(splitWeek.map(entry => entry.rawText), [fullRaw, fullRaw]);
  assert.deepEqual(splitWeek.map(entry => entry.aiRawPart), [partA, partB]);

  // Week picker options include recent weeks plus any older week with entries.
  state = addMistakeEntry(state, { id: 'old1', date: '2026-08-10', rawText: '예전 실수', nowIso: NOW_ISO });
  const options = buildReviewWeekOptions(state, Temporal.PlainDate.from('2026-12-05'), 4);
  assert.equal(options[0]?.weekSaturday, '2026-12-05');
  assert.equal(options[0]?.isCurrent, true);
  assert.equal(options[0]?.entryCount, 1);
  assert.ok(options.some((opt) => opt.weekSaturday === '2026-08-15' && opt.entryCount === 1));
});

test('the Android editor is always taller than its text, so a new line fits before the view grows', () => {
  const paddings = 8;
  const base = 564;
  const room = diaryEndRoom(640);
  assert.equal(diaryEditorMinHeight(base, 0, room), base, 'height not reported yet');
  assert.equal(diaryEditorMinHeight(base, 120, room), base, 'a short entry keeps the anchor height');
  assert.equal(diaryEditorMinHeight(44, 36, 0), 44, 'an entry that is not being written gets no room');
  for (const lines of [1, 5, 11, 12, 40, 200]) {
    const textHeight = lines * DIARY_EDITOR_LINE_HEIGHT + paddings;
    for (const [minHeight, spare] of [[base, room], [44, DIARY_EDITOR_LINE_HEIGHT]] as const) {
      // What the EditText can show without scrolling itself: its height less its paddings.
      const inner = diaryEditorMinHeight(minHeight, textHeight, spare) - paddings;
      const nextLine = (lines + 1) * DIARY_EDITOR_LINE_HEIGHT;
      assert.ok(nextLine <= inner, `line ${lines + 1} fits at once (min ${minHeight})`);
    }
  }
  // The old layout kept the room as bottom padding: from the 11th line on, the next one never fit.
  const oldInner = (lines: number) => Math.max(base, lines * DIARY_EDITOR_LINE_HEIGHT + paddings + room) - paddings - room;
  assert.ok(12 * DIARY_EDITOR_LINE_HEIGHT > oldInner(11));
});

test('days in a row without writing are one line, held by the latest of them', () => {
  const dates = buildChronologicalDiaryDates(Temporal.PlainDate.from('2026-12-30'), 7);
  const folded = foldEmptyDays(dates, iso => ['2026-12-27', '2026-12-30'].includes(iso));
  assert.deepEqual([...folded.keys()], ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-29']);
  assert.equal(folded.get('2026-12-24'), null);
  assert.deepEqual(folded.get('2026-12-26'), { dates: ['2026-12-24', '2026-12-25', '2026-12-26'], from: '2026-12-24', to: '2026-12-26' });
  // One empty day alone stays a day one can write in.
  assert.equal(foldEmptyDays(dates, iso => iso !== '2026-12-26').size, 0);
  const today = Temporal.PlainDate.from('2026-12-30');
  assert.equal(formatDaySpan('2026-12-24', '2026-12-26', today), '12월 24일~26일');
  assert.equal(formatDaySpan('2026-11-28', '2026-12-03', today), '11월 28일~12월 3일');
  assert.equal(formatDaySpan('2025-12-30', '2026-01-02', today), '2025년 12월 30일~1월 2일');
});

test('a step back over empty weeks ends at the next day with writing', () => {
  const bottom = Temporal.PlainDate.from('2026-12-30');
  const step = (dates: string[], loaded = 7) => olderDaysToShow(bottom, loaded, dates, 14, 60, 3650);
  assert.equal(step([]), 21, 'a page');
  assert.equal(step(['2026-12-20']), 21, 'already within the page');
  assert.equal(step(['2026-11-15', '2026-10-01', '2026-12-29']), 46, 'on to 11월 15일');
  assert.equal(step(['2026-01-01']), 21, 'too far for one step');
  assert.equal(step([], 3645), 3650);
});

test('기록 남기기 writes where the cursor was and over what was selected there, also when its keyboard was put away', () => {
  const today = '2026-12-30', yesterday = '2026-12-29', at = { start: 3, end: 6 };
  const run = (cursor: string | null, shown: string, keyboardAway: boolean) => {
    let focused = cursor;
    const wrote: [string, string][] = [];
    startDiaryWriting({
      // As the page resolves it: the box with the cursor, else the day that is shown.
      day: () => focused ?? shown,
      box: iso => ({ isFocused: () => focused === iso, selection: () => at, blur: () => { focused = null; } }),
      keyboardAway,
      write: (iso, held) => {
        const range = quickInsertRange(9, held ?? (focused === iso ? at : null), at);
        wrote.push([iso, applyDiaryQuickInsert('abcDEFghi', range, 'timestamp', '10:00').text]);
      },
    });
    return { wrote, focused };
  };
  assert.deepEqual(run(today, yesterday, true), { wrote: [[today, 'abc\n\n10:00\nghi']], focused: null }, 'a fresh focus, in the same day');
  assert.deepEqual(run(today, today, false), { wrote: [[today, 'abc\n\n10:00\nghi']], focused: today }, 'the keyboard is up: the cursor stays');
  assert.deepEqual(run(null, yesterday, true).wrote, [[yesterday, 'abcDEF\n\n10:00\nghi']], 'no cursor: nothing is replaced');
  assert.deepEqual(quickInsertRange(9, null, null), { start: 9, end: 9 }, 'a day nobody was in yet: at its end');
});

test('the page is at one day: gone to, filling most of the view, or folded in it, and never out of sight', () => {
  const folded = new Map([['2026-09-28', null], ['2026-09-29', null]]);
  const boxes = [
    { iso: '2026-09-23', y: 50, height: 120 }, { iso: '2026-09-28', y: 170, height: 0 }, { iso: '2026-09-29', y: 170, height: 48 },
    { iso: '2026-09-30', y: 218, height: 5600 }, { iso: '2026-10-01', y: 5818, height: 80 }, { iso: '2026-10-02', y: 5898, height: 300 },
  ];
  const at = (top: number, height: number, chosen = '2026-12-30', cursor: string | null = null) => diaryDayInView({ boxes, top, height, cursor, chosen, folded });
  assert.equal(at(170, 50), '2026-09-30', 'two points of a day come before a folded line');
  assert.equal(at(170, 48), '2026-09-29', 'only a folded line, in another month than today');
  assert.equal(at(172, 40, '2026-09-23'), '2026-09-29', 'nor the day that was gone to and left');
  assert.equal(at(2000, 480), '2026-09-30', 'a day of which a few percent are in view');
  assert.equal(at(0, 480), '2026-09-30');
  assert.equal(at(0, 480, '2026-09-23'), '2026-09-23', 'gone to, and all of it in view');
  assert.equal(at(100, 480, '2026-09-23'), '2026-09-30');
  assert.equal(at(5700, 480), '2026-10-02');
  assert.equal(at(5700, 480, '2026-10-01', '2026-09-23'), '2026-10-01', 'gone to, while the cursor stayed in a day out of view');
  assert.equal(at(9000, 480), null, 'nothing is laid out there yet');
});

test('a day with the cursor that was scrolled out of view gets no voice, copy or delete, only 기록 남기기', () => {
  const yesterday = '2026-12-29', today = '2026-12-30', folded = new Set<string>();
  const boxes = [{ iso: yesterday, y: 20, height: 600 }, { iso: today, y: 620, height: 500 }];
  const at = (top: number) => diaryDayInView({ boxes, top, height: 480, cursor: yesterday, chosen: yesterday, folded });
  assert.equal(at(620), today);
  assert.equal(at(600), today, 'the last points of it');
  assert.equal(at(400), yesterday, 'enough of it in view: the words go to the cursor');
  const wrote: string[] = [];
  startDiaryWriting({
    day: () => yesterday, keyboardAway: false, write: iso => wrote.push(iso),
    box: () => ({ isFocused: () => true, selection: () => ({ start: 0, end: 0 }), blur: () => {} }),
  });
  assert.deepEqual(wrote, [yesterday]);
});

test('a comfort scroll that is still running is not started over', () => {
  const last = { target: 1200, at: 10_000 };
  assert.equal(comfortScrollInFlight(null, 1200, 10_050), false);
  assert.equal(comfortScrollInFlight(last, 1200, 10_050), true, 'next keystroke, same line');
  assert.equal(comfortScrollInFlight(last, 1201, 10_050), true, 'rounding noise');
  assert.equal(comfortScrollInFlight(last, 1228, 10_050), false, 'a new line is a new target');
  assert.equal(comfortScrollInFlight(last, 1200, 10_000 + CARET_COMFORT_SCROLL_MS), false, 'finished: correct it if still off');
  assert.equal(comfortScrollInFlight(last, 1200, 9_000), false, 'clock moved back');
});

test('the strip holds the three daily notebooks and 노트함, and every link and stored value stays valid', () => {
  assert.deepEqual(STRIP.map(row => row.label), ['관찰일기', '우정잉 일기', '실수노트', '노트함']);
  assert.deepEqual(VIEW_ORDER, ['thought', 'rewrite', 'mistake', 'box', 'insight', 'bucket', 'note']);
  for (const id of ['thought', 'mistake', 'rewrite', 'insight', 'bucket', 'note', 'box']) assert.ok(isDiaryView(id));
  // 노트함 is a place, not a kind of record.
  assert.equal(isDiarySection('box'), false);
  assert.equal(isDiaryView('unknown'), false);
});

test('an edited mistake keeps its text when the note was changed or deleted elsewhere meanwhile', () => {
  const state = addMistakeEntry({ entries: [], reviews: {} }, { id: 'm1', date: '2026-11-29', rawText: '처음 글', nowIso: NOW_ISO });
  const opened = state.entries[0];
  const texts = (next: typeof state) => next.entries.map(e => [e.id, e.date, e.rawText]);
  assert.deepEqual(texts(saveMistakeEdit(state, opened, '고친 글', 'm2', LATER_ISO)), [['m1', '2026-11-29', '고친 글']]);
  const deleted = { entries: [], reviews: {} };
  assert.deepEqual(texts(saveMistakeEdit(deleted, opened, '고친 글', 'm2', LATER_ISO)), [['m2', '2026-11-29', '고친 글']]);
  assert.equal(saveMistakeEdit(deleted, opened, '처음 글', 'm2', LATER_ISO), deleted, 'an unchanged text does not bring a deleted note back');
  const elsewhere = updateMistakeRawText(state, 'm1', '다른 기기 글', LATER_ISO);
  assert.deepEqual(texts(saveMistakeEdit(elsewhere, opened, '고친 글', 'm2', LATER_ISO)),
    [['m1', '2026-11-29', '다른 기기 글'], ['m2', '2026-11-29', '고친 글']]);
});
