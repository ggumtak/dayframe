import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';
import { appGuide, guideMatches, screensForSearch } from './appGuide.ts';

const guide = appGuide(DEFAULT_TAB_BAR, true);
const found = (query: string, tasks: boolean) => screensForSearch(guide, query, tasks).map((entry) => entry.title);

test('beside found tasks only screens named like the search show, two at most', () => {
  assert.deepEqual(found('설정', true), ['설정']);
  assert.ok(found('습관', true).length === 2);
  assert.equal(found('습관', true)[0], '습관');
  // Only in a description or a keyword, so not above somebody's tasks.
  assert.deepEqual(found('다크', true), []);
  assert.deepEqual(found('치과', true), []);
});

test('with no task found it offers what 화면 찾기 finds', () => {
  assert.deepEqual(found('다크', false), ['화면 테마 · 표시']);
  assert.ok(found('백업', false).includes('데이터 · 백업 · 동기화'));
  assert.ok(found('알림', false).length <= 5);
  assert.deepEqual(found('없는말', false), []);
});

test('a filter, one letter or the search page itself is no screen', () => {
  for (const query of ['#설정', '@집 설정', '-#설정', '설', '', '  ', '검색']) assert.deepEqual(found(query, true), [], query);
});

test('화면 찾기 leads to the search over all records, and the task search does not repeat its own row for it', () => {
  assert.equal(guideMatches(guide, '모든 기록 검색')[0]?.route, '/records-search');
  assert.ok(!found('모든 기록', false).includes('모든 기록 검색'));
});

test('the suggestions and the daily goal still lead to 집중', () => {
  const guide = appGuide(DEFAULT_TAB_BAR, true);
  for (const query of ['오늘의 추천', '집중 추천', '하루 목표']) {
    assert.ok(guideMatches(guide, query).some(entry => entry.id === 'focus'), query);
  }
});

test('names that left the 할 일 screen still lead to where the thing is now', () => {
  const ids = (query: string) => guideMatches(guide, query).map(entry => entry.id);
  assert.ok(ids('진행률').includes('index') && ids('진행률').includes('overview'));
  assert.equal(ids('타임라인')[0], 'timeline');
  assert.deepEqual(found('타임라인', true), ['시간표']);
  assert.deepEqual(found('시간표', true), ['시간표']);
  assert.equal(ids('매트릭스')[0], 'matrix');
});
