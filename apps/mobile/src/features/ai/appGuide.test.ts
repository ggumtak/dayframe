import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';
import { appGuide, screensForSearch } from './appGuide.ts';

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
  assert.deepEqual(found('다크', false), ['테마 및 화면']);
  assert.ok(found('백업', false).includes('데이터 · 백업 · 동기화'));
  assert.ok(found('알림', false).length <= 5);
  assert.deepEqual(found('없는말', false), []);
});

test('a filter, one letter or the search page itself is no screen', () => {
  for (const query of ['#설정', '@집 설정', '-#설정', '설', '', '  ', '검색']) assert.deepEqual(found(query, true), [], query);
});
