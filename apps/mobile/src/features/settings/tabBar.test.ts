import assert from 'node:assert/strict';
import { test } from 'node:test';

import { joinPreference, splitPreference } from './preferenceFields.ts';
import { STARTUP_LABELS } from './labels.ts';
import {
  DEFAULT_TAB_BAR, fitTabs, hiddenTabs, isDefaultTabBar, isTabName, moveTab, normalizeTabBar, parseTabBar, setTabHidden, tabBarPatch, TAB_LABELS, visibleTabs,
} from './tabBar.ts';

test('stock six-tab order inserts 성장, custom order appends once, hidden survives a missing order field', () => {
  const old = ['inbox', 'upcoming', 'habits', 'focus', 'diary'];
  assert.deepEqual(normalizeTabBar({ order: old }), DEFAULT_TAB_BAR);
  assert.deepEqual(normalizeTabBar({ order: old, hidden: ['habits'] }).hidden, ['habits']);
  const custom = { order: [...old].reverse(), hidden: ['focus'] };
  const upgraded = normalizeTabBar(custom);
  assert.deepEqual(upgraded.order, [...custom.order, 'growth', 'skin']);
  const hidden = setTabHidden(upgraded, 'growth', true);
  assert.deepEqual(parseTabBar(JSON.stringify(hidden)), hidden);
  assert.ok(!visibleTabs(normalizeTabBar({ hidden: ['growth'] })).includes('growth'));
  assert.equal(STARTUP_LABELS.growth, '성장');
});

test('old six-tab hidden-field edits cannot undo an explicit choice about 성장', () => {
  const key = 'dayframe-tab-bar-v1';
  const initial = DEFAULT_TAB_BAR;
  const hidden = setTabHidden(initial, 'growth', true);
  const hide = splitPreference(key, JSON.stringify(tabBarPatch(initial, hidden)));
  const older = splitPreference(key, JSON.stringify({ hidden: ['inbox'] }));
  const updated = parseTabBar(joinPreference(key, { ...hide, ...older }));
  assert.deepEqual(updated.hidden, ['inbox', 'growth']);
  const show = splitPreference(key, JSON.stringify(tabBarPatch(updated, setTabHidden(updated, 'growth', false))));
  assert.deepEqual(parseTabBar(joinPreference(key, { ...hide, ...show })).hidden, ['inbox']);
});

test('bar preserves 44dp, custom order and hidden flags through compact layouts', () => {
  const names = visibleTabs(DEFAULT_TAB_BAR);
  assert.deepEqual(fitTabs(names, 360).bar, names);
  assert.deepEqual(fitTabs(names, 352).bar, names);
  assert.ok(fitTabs(names, 351).more.length);
  assert.deepEqual(fitTabs(names, 320), { bar: ['index', 'upcoming', 'habits', 'focus', 'growth', 'skin'], more: ['inbox', 'diary'] });
  assert.equal(fitTabs(names, 360, 2).bar.length, 5);
  for (const n of [names, visibleTabs(setTabHidden(DEFAULT_TAB_BAR, 'growth', true)), ['index', ...names.slice(1).reverse()] as typeof names]) {
    for (const width of [280, 320, 360, 390, 860]) for (const scale of [1, 1.5, 2]) {
      const { bar, more } = fitTabs(n, width, scale);
      assert.deepEqual(bar, n.filter(v => !more.includes(v)));
      assert.deepEqual(more, n.filter(v => !bar.includes(v)));
      assert.equal(bar[0], 'index');
      assert.ok(width / (bar.length + (more.length ? 1 : 0)) >= Math.max(44, 25 * scale + 8));
    }
  }
});

test('기록 retains the diary ID in the tab bar, ordering and startup settings', () => {
  assert.equal(TAB_LABELS.diary, '기록');
  assert.equal(STARTUP_LABELS.diary, '기록');
  assert.equal(isTabName('기록'), false);
  assert.equal(isTabName('bucket'), false);
});

test('nothing stored, or something unreadable, gives the default bar', () => {
  for (const raw of [null, undefined, '', 'not json', '42', 'null', '"inbox"', '[]']) {
    assert.deepEqual(parseTabBar(raw), DEFAULT_TAB_BAR, String(raw));
  }
  assert.deepEqual(visibleTabs(DEFAULT_TAB_BAR), ['index', 'inbox', 'upcoming', 'habits', 'focus', 'growth', 'skin', 'diary']);
  assert.equal(isDefaultTabBar(DEFAULT_TAB_BAR), true);
});

test('a stored config round-trips', () => {
  const config = { order: ['diary', 'focus', 'habits', 'inbox', 'upcoming', 'growth', 'skin'], hidden: ['inbox'] };
  assert.deepEqual(parseTabBar(JSON.stringify(config)), config);
});

test('unknown ids and duplicates are dropped, missing tabs are appended in default order', () => {
  const parsed = parseTabBar(JSON.stringify({ order: ['habits', 'calendar', 'habits', 7, 'index'], hidden: ['focus', 'focus', 'calendar', 'index'] }));
  assert.deepEqual(parsed, { order: ['habits', 'inbox', 'upcoming', 'focus', 'diary', 'growth', 'skin'], hidden: ['focus'] });
  // 오늘 can never be hidden or moved.
  assert.deepEqual(visibleTabs(parsed), ['index', 'habits', 'inbox', 'upcoming', 'diary', 'growth', 'skin']);
});

test('fields of the wrong type are ignored', () => {
  assert.deepEqual(normalizeTabBar({ order: 'focus', hidden: { focus: true } }), DEFAULT_TAB_BAR);
  assert.deepEqual(normalizeTabBar({ hidden: ['upcoming'] }), { order: ['inbox', 'upcoming', 'habits', 'focus', 'growth', 'skin', 'diary'], hidden: ['upcoming'] });
});

test('moving a tab swaps it with its neighbour and stops at the ends', () => {
  const moved = moveTab(DEFAULT_TAB_BAR, 'habits', -1);
  assert.deepEqual(moved.order, ['inbox', 'habits', 'upcoming', 'focus', 'growth', 'skin', 'diary']);
  assert.deepEqual(moveTab(moved, 'habits', 1).order, DEFAULT_TAB_BAR.order);
  assert.equal(moveTab(DEFAULT_TAB_BAR, 'inbox', -1), DEFAULT_TAB_BAR);
  assert.equal(moveTab(DEFAULT_TAB_BAR, 'diary', 1), DEFAULT_TAB_BAR);
  assert.equal(isDefaultTabBar(moved), false);
});

test('hiding and showing tabs', () => {
  const hidden = setTabHidden(setTabHidden(DEFAULT_TAB_BAR, 'focus', true), 'inbox', true);
  assert.deepEqual(visibleTabs(hidden), ['index', 'upcoming', 'habits', 'growth', 'skin', 'diary']);
  assert.deepEqual(hiddenTabs(hidden), ['inbox', 'focus']);
  assert.equal(setTabHidden(hidden, 'focus', true), hidden);
  const shown = setTabHidden(hidden, 'inbox', false);
  assert.deepEqual(visibleTabs(shown), ['index', 'inbox', 'upcoming', 'habits', 'growth', 'skin', 'diary']);
  assert.deepEqual(shown.order, DEFAULT_TAB_BAR.order);
});

test('every movable tab can be hidden, leaving 오늘 alone', () => {
  let config = DEFAULT_TAB_BAR;
  for (const tab of DEFAULT_TAB_BAR.order) config = setTabHidden(config, tab, true);
  assert.deepEqual(visibleTabs(config), ['index']);
});

test('a bar saved while the retired 퀘스트 tab existed drops it and keeps everything else', () => {
  const saved = JSON.stringify({ order: ['rpg', 'habits', 'inbox', 'upcoming', 'focus', 'diary'], hidden: ['rpg', 'focus'] });
  const parsed = parseTabBar(saved);
  assert.deepEqual(parsed, { order: ['habits', 'inbox', 'upcoming', 'focus', 'diary', 'growth', 'skin'], hidden: ['focus'] });
  assert.deepEqual(visibleTabs(parsed), ['index', 'habits', 'inbox', 'upcoming', 'diary', 'growth', 'skin']);
  assert.equal(isDefaultTabBar(normalizeTabBar({ order: ['rpg', ...DEFAULT_TAB_BAR.order], hidden: ['rpg'] })), true);
  // A last tab stored as 'rpg' is no longer a tab, so start-up falls back to 오늘.
  assert.equal(isTabName('rpg'), false);
  assert.equal(isTabName('index'), true);
  assert.equal(isTabName('diary'), true);
});

test('seven-tab upgrade keeps custom order and protects 피부 across legacy visibility changes', () => {
  const old = DEFAULT_TAB_BAR.order.filter(t => t !== 'skin');
  assert.deepEqual(normalizeTabBar({ order: old }), DEFAULT_TAB_BAR);
  const order = old.reverse();
  const upgraded = normalizeTabBar({ order });
  assert.deepEqual(upgraded.order, [...order, 'skin']);
  const key = 'dayframe-tab-bar-v1';
  const hide = tabBarPatch(upgraded, setTabHidden(upgraded, 'skin', true));
  const fields = splitPreference(key, JSON.stringify(hide));
  const legacy = splitPreference(key, JSON.stringify({ hidden: ['inbox'], order }));
  assert.deepEqual(parseTabBar(joinPreference(key, { ...fields, ...legacy })).hidden, ['inbox', 'skin']);
});
