import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SavedFilter } from '../../../../../packages/shared/savedFilters.ts';
import { parseSearchQuery } from '../../lib/search.ts';
import { followRenames, parseWritten, type Renames, renamesBetween, type Written } from './filterNames.ts';

const filter = (query: string, id = query): SavedFilter => ({ id, name: '필터', icon: 'filter', query, quickFilters: [], includeCompleted: false, pinned: false });
const named = (names: string[]) => names.map((name, i) => ({ id: String(i), name }));
/** The names before and after, each at its own place. */
const names = (before: string[] = [], now = before) => renamesBetween(named(before), named(now));
const follow = (query: string, lists = names(), tags = names()) => followRenames([filter(query)], [], lists, tags).filters[0].query;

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
  assert.equal(followRenames(filters, [], names(['업무'], ['일']), names()).filters, filters);
  const a = { id: 'a', name: '업무' };
  assert.deepEqual(renamesBetween(undefined, [a]).changes, []);
  assert.deepEqual(renamesBetween([a], undefined).changes, []);
  assert.deepEqual(renamesBetween([a], [{ id: 'c', name: '업무' }]).changes, []);
});

/** One phone over several renames. What it wrote goes through storage each time, as after a restart. */
function phone(...queries: string[]) {
  let filters = queries.map((query, i) => filter(query, String(i)));
  let written: Written[] = [];
  return {
    see(lists: Renames, tags: Renames = names()) {
      ({ filters, written } = followRenames(filters, parseWritten(JSON.stringify(written)), lists, tags));
      return filters.map(item => item.query);
    },
    edit(query: string) { filters = [{ ...filters[0], query }, ...filters.slice(1)]; },
  };
}
const list = (id: string, name: string) => ({ id, name });

test('a refused rename is taken back, also when another list has the refused name', () => {
  const mine = [list('a', '업무')], tried = [list('a', '일')], real = [...mine, list('b', '일')];
  const run = phone('#업무', '#일', '#일 #업무');
  assert.deepEqual(run.see(renamesBetween(mine, tried)), ['#일', '#일', '#일 #일']);
  assert.deepEqual(run.see(renamesBetween(tried, real)), ['#업무', '#일', '#일 #업무']);

  // One edited in between keeps the edit.
  const edited = phone('#업무', '#일');
  edited.see(renamesBetween(mine, tried));
  edited.edit('p1 #일');
  assert.deepEqual(edited.see(renamesBetween(tried, real)), ['p1 #업무', '#일']);
});

test('only the refused one of several renames is taken back', () => {
  // Two at once, of which the second is given back later.
  const both = phone('#X', '#Y');
  assert.deepEqual(both.see(renamesBetween([list('x', 'X'), list('y', 'Y')], [list('x', 'X2'), list('y', 'Y2')])), ['#X2', '#Y2']);
  assert.deepEqual(both.see(renamesBetween([list('x', 'X2'), list('y', 'Y2')], [list('x', 'X2'), list('y', 'Y')])), ['#X2', '#Y']);

  // A tag in the same filter got its new name after the list did.
  const run = phone('#업무 @집');
  run.see(names(['업무'], ['일']));
  assert.deepEqual(run.see(names(), names(['집'], ['우리'])), ['#일 @우리']);
  assert.deepEqual(run.see(renamesBetween([list('0', '일')], [list('0', '업무'), list('b', '일')])), ['#업무 @우리']);
});

test('two refused renames of one list in a row are both taken back', () => {
  const run = phone('#업무', '#작업');
  const other = [list('b', '일'), list('c', '작업')];
  run.see(renamesBetween([list('a', '업무')], [list('a', '일')]));
  assert.deepEqual(run.see(renamesBetween([list('a', '일')], [list('a', '작업')])), ['#작업', '#작업']);
  assert.deepEqual(run.see(renamesBetween([list('a', '작업')], [list('a', '업무'), ...other])), ['#업무', '#작업']);
});

test('what was written comes back from storage whole or not at all', () => {
  assert.deepEqual(parseWritten('{}'), []);
  assert.deepEqual(parseWritten('[null, 1, {"mark":"#"}, {"mark":"#","item":{"id":"a","from":"b","to":"c"},"words":[{}]}]'), []);
});
