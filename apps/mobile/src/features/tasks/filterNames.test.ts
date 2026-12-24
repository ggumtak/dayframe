import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SavedFilter } from '../../../../../packages/shared/savedFilters.ts';
import { parseSearchQuery } from '../../lib/search.ts';
import { renamed, renameInFilters } from './filterNames.ts';

const filter = (query: string): SavedFilter => ({ id: query, name: '필터', icon: 'filter', query, quickFilters: [], includeCompleted: false, pinned: false });
const none = new Map<string, string>();
const follow = (query: string, lists: [string, string][], tags: [string, string][] = []) =>
  renameInFilters([filter(query)], { lists: new Map(lists), tags: new Map(tags) })[0].query;

test('a new name goes into every way a filter names a list or a tag', () => {
  assert.equal(follow('#업무 p1 회의', [['업무', '일']]), '#일 p1 회의');
  assert.equal(follow('-#업무 -@집 @"큰 일"', [['업무', '회사 일']], [['집', '우리집'], ['큰 일', '작은일']]), '-#"회사 일" -@우리집 @작은일');
  assert.equal(follow('#"장 보기"', [['장 보기', '마트']]), '#마트');
  assert.equal(follow('#장보기', [['장 보기', '마트']]), '#마트');
  assert.equal(follow('#WORK', [['Work', 'Home']]), '#Home');
  // Free words, a tag of the same name and a part of a name are something else.
  for (const query of ['업무', '@업무', '"#업무 보기"', '#업무일지', '#업']) assert.equal(follow(query, [['업무', '일']]), query);
});

test('the changed filter reads back as the new name', () => {
  for (const name of ['회사 일', '일', 'a"b', '"따옴표" 목록', '$& $1']) {
    const query = follow('#업무 due:today', [['업무', name]]);
    const parsed = parseSearchQuery(query);
    assert.equal(parsed.projectTerms.length, 1, query);
    assert.equal(parsed.dueFilter, 'today', query);
    if (!name.includes('"')) assert.equal(parsed.projectTerms[0], name);
  }
});

test('filters without the name stay the same objects', () => {
  const filters = [filter('p1'), filter('#다른')];
  assert.equal(renameInFilters(filters, { lists: new Map([['업무', '일']]), tags: none }), filters);
});

test('only what kept its id and lost its name counts as renamed', () => {
  const a = { id: 'a', name: '업무' }, b = { id: 'b', name: '집' };
  assert.deepEqual([...renamed([a, b], [{ ...a, name: '일' }, b])], [['업무', '일']]);
  assert.deepEqual([...renamed(undefined, [a])], []);
  assert.deepEqual([...renamed([a], [])], []);
  assert.deepEqual([...renamed([a], [{ id: 'c', name: '업무' }])], []);
  // Swapped on another device, which has changed its filters too.
  assert.deepEqual([...renamed([a, b], [{ ...a, name: '집' }, { ...b, name: '업무' }])], []);
  // The old name was given to a new list at once.
  assert.deepEqual([...renamed([a], [{ ...a, name: '일' }, { id: 'c', name: '업무' }])], []);
});
