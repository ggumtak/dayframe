import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SETTING_TAKES } from '../../../../../packages/shared/accountSettings.ts';
import { DONE_WINDOW_LABELS, LIST_SORT_LABELS, TODAY_GROUP_LABELS, TODAY_SORT_LABELS, TODAY_VIEW_LABELS } from '../settings/labels.ts';
import { parsePresets, presetsOf, viewSettings, windowOf, windowText } from './moreSettings.ts';

test('an untouched or unreadable view reads as what its screen shows', () => {
  const now = viewSettings((key) => (key === 'dayframe-today-sort' ? 'manual' : key === 'dayframe-list-sort' ? 'gone' : null));
  assert.deepEqual([now.today_sort, now.list_sort, now.list_done_window], ['manual', 'manual', '7']);
});

test('every view choice has the word its screen uses', () => {
  const words = { today_view: TODAY_VIEW_LABELS, today_sort: TODAY_SORT_LABELS, today_group: TODAY_GROUP_LABELS, list_sort: LIST_SORT_LABELS, list_done_window: DONE_WINDOW_LABELS };
  for (const [name, labels] of Object.entries(words)) {
    const takes = SETTING_TAKES[name as keyof typeof words];
    assert.ok('values' in takes);
    assert.deepEqual(Object.keys(labels).sort(), [...takes.values].sort());
  }
});

test('buttons and hours survive the trip through one text', () => {
  assert.deepEqual(presetsOf(parsePresets('오늘 | 1,000원')!), ['오늘', '1,000원']);
  assert.deepEqual(presetsOf(parsePresets('clear')!), []);
  assert.equal(parsePresets(' '), null);
  assert.equal(parsePresets('가'.repeat(41)), null);
  assert.equal(windowText(windowOf('9:00-22:30')!), '09:00-22:30');
  assert.equal(windowOf('09:00-24:30'), null);
});
