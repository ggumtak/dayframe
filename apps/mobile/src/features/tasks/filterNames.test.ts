import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SavedFilter } from '../../../../../packages/shared/savedFilters.ts';
import { parseSearchQuery } from '../../lib/search.ts';
import { filterFollower, renameInFilters, renamesBetween } from './filterNames.ts';

const filter = (query: string, id = query): SavedFilter => ({ id, name: '필터', icon: 'filter', query, quickFilters: [], includeCompleted: false, pinned: false });
const named = (names: string[]) => names.map((name, i) => ({ id: String(i), name }));
/** The names before and after, each at its own place. */
const names = (before: string[] = [], now = before) => renamesBetween(named(before), named(now));
const follow = (query: string, lists = names(), tags = names()) => renameInFilters([filter(query)], lists, tags)[0].query;

test('a new name goes into every way a filter names a list or a tag', () => {
  assert.equal(follow('#업무 p1 회의', names(['업무'], ['일'])), '#일 p1 회의');
  assert.equal(follow('-#업무 -@집 @"큰 일"', names(['업무'], ['회사 일']), names(['집', '큰 일'], ['우리집', '작은일'])), '-#"회사 일" -@우리집 @작은일');
  assert.equal(follow('#"장 보기"', names(['장 보기'], ['마트'])), '#마트');
  assert.equal(follow('#장보기', names(['장 보기'], ['마트'])), '#마트');
  assert.equal(follow('#WORK', names(['Work'], ['Home'])), '#Home');
  // Free words, a tag of the same name and a part of a name are something else.
  for (const query of ['업무', '@업무', '"#업무 보기"', '#업무일지', '#업']) assert.equal(follow(query, names(['업무'], ['일'])), query);
});

test('a name that something has now is left alone', () => {
  // Swapped on another device, which has changed its filters too.
  assert.equal(follow('#업무 #집', names(['업무', '집'], ['집', '업무'])), '#업무 #집');
  // The old name was given to a new list at once.
  assert.equal(follow('#업무', names(['업무'], ['일', '업무'])), '#업무');
  // Two lists that differ by a space only.
  assert.equal(follow('#장보기 #"장 보기"', names(['장 보기', '장보기'], ['마트', '장보기'])), '#장보기 #마트');
});

test('the changed filter reads back as the new name', () => {
  for (const name of ['회사 일', '일', 'a"b', '"따옴표" 목록', '$& $1']) {
    const query = follow('#업무 due:today', names(['업무'], [name]));
    const parsed = parseSearchQuery(query);
    assert.equal(parsed.projectTerms.length, 1, query);
    assert.equal(parsed.dueFilter, 'today', query);
    if (!name.includes('"')) assert.equal(parsed.projectTerms[0], name);
  }
});

test('filters without the name stay the same objects, and only what kept its id was renamed', () => {
  const filters = [filter('p1'), filter('#다른')];
  assert.equal(renameInFilters(filters, names(['업무'], ['일']), names()), filters);
  const a = { id: 'a', name: '업무' };
  assert.deepEqual(renamesBetween(undefined, [a]).changes, []);
  assert.deepEqual(renamesBetween([a], undefined).changes, []);
  assert.deepEqual(renamesBetween([a], [{ id: 'c', name: '업무' }]).changes, []);
});

test('a refused rename is taken back, also when another list has the refused name', () => {
  const run = filterFollower();
  const start = [filter('#업무', 'f'), filter('#일', 'g')];
  const mine = [{ id: 'a', name: '업무' }], tried = [{ id: 'a', name: '일' }], real = [...mine, { id: 'b', name: '일' }];
  const during = run(start, renamesBetween(mine, tried), names());
  assert.deepEqual(during.map(item => item.query), ['#일', '#일']);
  assert.deepEqual(run(during, renamesBetween(tried, real), names()).map(item => item.query), ['#업무', '#일']);

  // One edited in between keeps the edit.
  const again = filterFollower();
  const edited = again(start, renamesBetween(mine, tried), names()).map(item => (item.id === 'f' ? { ...item, query: '#일 p1' } : item));
  assert.deepEqual(again(edited, renamesBetween(tried, real), names()).map(item => item.query), ['#일 p1', '#일']);
});
