import assert from 'node:assert/strict';
import { test } from 'node:test';

import { joinPreference, splitPreference } from './preferenceFields.ts';
import { STARTUP_LABELS } from './labels.ts';
import {
  DEFAULT_TAB_BAR, fitTabs, hiddenTabs, isDefaultTabBar, isTabName, moveTab, normalizeTabBar, parseStoredBar, parseTabBar, resumeTab, setTabHidden, stepTab, tabBarPatch, TAB_LABELS, visibleTabs,
} from './tabBar.ts';

test('stock six-tab order inserts 성장, custom order appends once, hidden survives a missing order field', () => {
  const old = ['inbox', 'upcoming', 'habits', 'focus', 'diary'];
  assert.deepEqual(normalizeTabBar({ order: old }), DEFAULT_TAB_BAR);
  assert.deepEqual(normalizeTabBar({ order: old, hidden: ['habits'] }).hidden, ['habits']);
  const custom = { order: [...old].reverse(), hidden: ['focus'] };
  const upgraded = normalizeTabBar(custom);
  assert.deepEqual(upgraded.order, [...custom.order, 'growth', 'workout']);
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

test('Tab steps through her own order, skips hidden tabs and wraps at both ends', () => {
  const config = normalizeTabBar({ order: ['diary', 'habits', 'inbox', 'focus', 'upcoming', 'growth', 'workout'], hidden: ['inbox', 'growth'] });
  const walk = (from: string, step: -1 | 1) => {
    const seen = [from];
    for (let at = stepTab(config, from, step); at && !seen.includes(at); at = stepTab(config, at, step)) seen.push(at);
    return seen;
  };
  assert.deepEqual(walk('index', 1), ['index', 'diary', 'habits', 'focus', 'upcoming', 'workout']);
  assert.deepEqual(walk('index', -1), ['index', 'workout', 'upcoming', 'focus', 'habits', 'diary']);
  assert.equal(stepTab(config, 'workout', 1), 'index');
  // Tabs that do not fit the bar sit under 더 and are still stepped through.
  assert.ok(fitTabs(visibleTabs(DEFAULT_TAB_BAR), 320).more.includes('diary'));
  assert.equal(stepTab(DEFAULT_TAB_BAR, 'index', -1), 'diary');
  // A hidden tab opened from 설정, and a bar with 할 일 alone.
  assert.equal(stepTab(config, 'inbox', 1), 'index');
  assert.equal(stepTab(config, 'inbox', -1), 'workout');
  const alone = normalizeTabBar({ hidden: [...DEFAULT_TAB_BAR.order] });
  assert.equal(stepTab(alone, 'index', 1), undefined);
  assert.equal(stepTab(alone, 'habits', 1), 'index');
});

test('bar preserves 44dp, custom order and hidden flags through compact layouts', () => {
  const names = visibleTabs(DEFAULT_TAB_BAR);
  assert.deepEqual(fitTabs(names, 360).more, []);
  assert.deepEqual(fitTabs(names, 412).bar, names);
  assert.ok(fitTabs(names, 351).more.length);
  assert.deepEqual(fitTabs(names, 320), { bar: ['index', 'upcoming', 'habits', 'focus', 'growth', 'workout'], more: ['inbox', 'diary'] });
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
  assert.deepEqual(visibleTabs(DEFAULT_TAB_BAR), ['index', 'inbox', 'upcoming', 'habits', 'focus', 'growth', 'workout', 'diary']);
  assert.equal(isDefaultTabBar(DEFAULT_TAB_BAR), true);
});

test('a stored config round-trips', () => {
  const config = { order: ['diary', 'focus', 'habits', 'inbox', 'upcoming', 'growth', 'workout'], hidden: ['inbox'] };
  assert.deepEqual(parseTabBar(JSON.stringify(config)), config);
});

test('unknown ids and duplicates are dropped, missing tabs are appended in default order', () => {
  const parsed = parseTabBar(JSON.stringify({ order: ['habits', 'calendar', 'habits', 7, 'index'], hidden: ['focus', 'focus', 'calendar', 'index'] }));
  assert.deepEqual(parsed, { order: ['habits', 'inbox', 'upcoming', 'focus', 'diary', 'growth', 'workout'], hidden: ['focus'] });
  // 오늘 can never be hidden or moved.
  assert.deepEqual(visibleTabs(parsed), ['index', 'habits', 'inbox', 'upcoming', 'diary', 'growth', 'workout']);
});

test('fields of the wrong type are ignored', () => {
  assert.deepEqual(normalizeTabBar({ order: 'focus', hidden: { focus: true } }), DEFAULT_TAB_BAR);
  assert.deepEqual(normalizeTabBar({ hidden: ['upcoming'] }), { order: ['inbox', 'upcoming', 'habits', 'focus', 'growth', 'workout', 'diary'], hidden: ['upcoming'] });
});

test('moving a tab swaps it with its neighbour and stops at the ends', () => {
  const moved = moveTab(DEFAULT_TAB_BAR, 'habits', -1);
  assert.deepEqual(moved.order, ['inbox', 'habits', 'upcoming', 'focus', 'growth', 'workout', 'diary']);
  assert.deepEqual(moveTab(moved, 'habits', 1).order, DEFAULT_TAB_BAR.order);
  assert.equal(moveTab(DEFAULT_TAB_BAR, 'inbox', -1), DEFAULT_TAB_BAR);
  assert.equal(moveTab(DEFAULT_TAB_BAR, 'diary', 1), DEFAULT_TAB_BAR);
  assert.equal(isDefaultTabBar(moved), false);
});

test('hiding and showing tabs', () => {
  const hidden = setTabHidden(setTabHidden(DEFAULT_TAB_BAR, 'focus', true), 'inbox', true);
  assert.deepEqual(visibleTabs(hidden), ['index', 'upcoming', 'habits', 'growth', 'workout', 'diary']);
  assert.deepEqual(hiddenTabs(hidden), ['inbox', 'focus']);
  assert.equal(setTabHidden(hidden, 'focus', true), hidden);
  const shown = setTabHidden(hidden, 'inbox', false);
  assert.deepEqual(visibleTabs(shown), ['index', 'inbox', 'upcoming', 'habits', 'growth', 'workout', 'diary']);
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
  assert.deepEqual(parsed, { order: ['habits', 'inbox', 'upcoming', 'focus', 'diary', 'growth', 'workout'], hidden: ['focus'] });
  assert.deepEqual(visibleTabs(parsed), ['index', 'habits', 'inbox', 'upcoming', 'diary', 'growth', 'workout']);
  assert.equal(isDefaultTabBar(normalizeTabBar({ order: ['rpg', ...DEFAULT_TAB_BAR.order], hidden: ['rpg'] })), true);
  // A last tab stored as 'rpg' is no longer a tab, so start-up falls back to 오늘.
  assert.equal(isTabName('rpg'), false);
  assert.equal(isTabName('index'), true);
  assert.equal(isTabName('diary'), true);
});

test('old stock bars upgrade, custom bars keep every relative position before projecting out skin', () => {
  const seven = DEFAULT_TAB_BAR.order.filter(t => t !== 'workout');
  const eight = [...seven.slice(0, -1), 'skin', 'diary'];
  for (const old of [seven, eight]) {
    assert.deepEqual(normalizeTabBar({ order: old }), DEFAULT_TAB_BAR);
    const order = [...old].reverse();
    assert.deepEqual(normalizeTabBar({ order }).order, [...order.filter(t => t !== 'skin'), 'workout']);
  }
  const custom = ['skin', ...seven];
  assert.deepEqual(normalizeTabBar({ order: custom }).order, [...seven, 'workout']);
  assert.equal(isTabName('skin'), false);
  assert.equal(resumeTab('skin'), 'habits');
  assert.equal(resumeTab('unknown'), undefined);
});

test('reading and unrelated edits preserve legacy visibility, slot and independent hidden flags', () => {
  const key = 'dayframe-tab-bar-v1';
  for (const skinHidden of [undefined, true, false]) for (const slot of [0, 3, 7]) {
    const order: string[] = [...DEFAULT_TAB_BAR.order].reverse();
    order.splice(slot, 0, 'skin');
    const raw = JSON.stringify({ order, hidden: ['skin', 'focus'], skinHidden });
    const wire = parseStoredBar(raw);
    const active = parseTabBar(raw);
    assert.deepEqual(active.hidden, ['focus']);
    assert.deepEqual(tabBarPatch(wire, active), {});
    const moved = moveTab(active, 'habits', -1);
    const next = setTabHidden(moved, 'workout', true);
    const patch = tabBarPatch(wire, next);
    assert.equal(patch.order?.[slot], 'skin');
    assert.equal(patch.hidden?.includes('skin'), skinHidden !== false);
    assert.ok(!Object.hasOwn(patch, 'skinHidden'));
    const fields = { ...splitPreference(key, raw), ...splitPreference(key, JSON.stringify(patch)) };
    const merged = joinPreference(key, fields);
    assert.deepEqual(parseTabBar(merged), next);
    assert.equal(parseStoredBar(merged).hidden.includes('skin'), skinHidden !== false);
    const legacy = splitPreference(key, JSON.stringify({ hidden: ['inbox', 'skin'] }));
    assert.deepEqual(parseTabBar(joinPreference(key, { ...fields, ...legacy })).hidden.sort(), ['inbox', 'workout']);
  }
});
