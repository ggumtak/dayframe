import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeTabBar } from '../settings/tabBar.ts';
import { isSingleKeyShortcut } from './normalize.ts';
import { tabKey } from './tabKey.ts';
import type { HardwareKeyEvent } from './types.ts';

const press = (key: string, extra: Partial<HardwareKeyEvent> = {}): HardwareKeyEvent => ({
  key, ctrl: false, alt: false, shift: false, meta: false, editing: false, repeat: false, modal: false, ...extra,
});
const config = normalizeTabBar({ order: ['diary', 'habits', 'inbox', 'focus', 'upcoming', 'growth', 'workout'], hidden: ['inbox'] });
const habits = ['(tabs)', 'habits'];

test('Tab goes to the next tab in her order, Shift+Tab to the previous one', () => {
  assert.deepEqual(tabKey(press('tab'), habits, config), { to: 'focus' });
  assert.deepEqual(tabKey(press('tab', { shift: true }), habits, config), { to: 'diary' });
  // 할 일 has no second segment.
  assert.deepEqual(tabKey(press('tab'), ['(tabs)'], config), { to: 'diary' });
  assert.deepEqual(tabKey(press('tab', { shift: true }), ['(tabs)'], config), { to: 'workout' });
  for (const other of [press('tab', { ctrl: true }), press('tab', { alt: true }), press(']')]) {
    assert.equal(tabKey(other, habits, config), null);
  }
});

test('Tab stays with a text field, an open sheet, and screens outside the tabs', () => {
  for (const shift of [false, true]) {
    assert.equal(tabKey(press('tab', { shift, editing: true }), habits, config), null);
    assert.equal(tabKey(press('tab', { shift, modal: true }), habits, config), null);
    assert.equal(tabKey(press('tab', { shift }), ['task', '[id]'], config), null);
    assert.equal(tabKey(press('tab', { shift }), ['habit', 'new'], config), null);
  }
});

test('a held Tab is taken but moves nowhere', () => {
  assert.deepEqual(tabKey(press('tab', { repeat: true }), habits, config), {});
  assert.deepEqual(tabKey(press('tab', { shift: true, repeat: true }), habits, config), {});
});

test('Tab does not depend on the single-key shortcut setting', () => {
  assert.equal(isSingleKeyShortcut(press('tab')), false);
  assert.equal(isSingleKeyShortcut(press('tab', { shift: true })), false);
});
