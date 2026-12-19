import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_PERSONAL_PREFS,
  DEFAULT_QUICK_ADD_PRESETS,
  groupDefaults,
  groupIsDefault,
  mergePersonalPrefs,
  normalizePersonalPrefs,
  parsePersonalPrefs,
  type PersonalPrefs,
  PREF_GROUPS,
  RETIRED_PREFS,
} from './prefs.ts';

test('missing or unreadable JSON returns the default preferences', () => {
  for (const raw of [null, undefined, '', 'not json', '123', 'null', '"compact"', '[]']) {
    assert.deepEqual(parsePersonalPrefs(raw), DEFAULT_PERSONAL_PREFS, String(raw));
  }
  assert.equal(DEFAULT_PERSONAL_PREFS.swipeLeft, 'complete');
  assert.equal(DEFAULT_PERSONAL_PREFS.swipeRightPrimary, 'schedule');
  assert.equal(DEFAULT_PERSONAL_PREFS.swipeRightSecondary, 'delete');
  assert.equal(DEFAULT_PERSONAL_PREFS.todayHabitsPosition, 'bottom');
  // 오늘 rows show title + time only (DESIGN.md rule 19); the old day bar is off.
  assert.equal(DEFAULT_PERSONAL_PREFS.showNotePreview, false);
  assert.equal(DEFAULT_PERSONAL_PREFS.showTodayFocusStrip, false);
  assert.deepEqual(DEFAULT_PERSONAL_PREFS.quickAddPresets, [...DEFAULT_QUICK_ADD_PRESETS]);
});

test('a valid full PersonalPrefs object round-trips through JSON', () => {
  const custom: PersonalPrefs = {
    dayStartHour: 3,
    startOfWeek: 'sunday',
    timeFormat: '24h',
    density: 'compact',
    completionEffect: 'spark',
    showNotePreview: false,
    swipeLeft: 'tomorrow',
    swipeRightPrimary: 'focus',
    swipeRightSecondary: 'none',
    startupTab: 'last',
    todayBadgeMode: 'overdue',
    todayHabitsPosition: 'top',
    showTodayFocusStrip: false,
    showAllDoneArt: false,
    quickAddDefaultProjectId: 'proj-123',
    quickAddKeepOpen: true,
    quickAddPresets: ['오늘', '주말', '15분간'],
    focusDailyGoalMinutes: 120,
    focusKeepAwake: false,
    focusDnd: false,
    focusQuiet: 'dnd',
    focusQuietBreaks: true,
    focusQuietUntilRoutinesDone: true,
    focusBlockUntilRoutinesDone: true,
    focusSound: 'alert',
    focusOverlay: false,
    singleKeyShortcuts: false,
  };
  assert.deepEqual(parsePersonalPrefs(JSON.stringify(custom)), custom);
});

test('numeric preferences are rounded and strictly clamped to valid ranges', () => {
  assert.equal(normalizePersonalPrefs({ dayStartHour: -4 }).dayStartHour, 0);
  assert.equal(normalizePersonalPrefs({ dayStartHour: 12 }).dayStartHour, 5);
  assert.equal(normalizePersonalPrefs({ dayStartHour: 2.6 }).dayStartHour, 3);
  assert.equal(normalizePersonalPrefs({ dayStartHour: Number.NaN }).dayStartHour, 0);
  assert.equal(normalizePersonalPrefs({ dayStartHour: Infinity }).dayStartHour, 0);
  assert.equal(normalizePersonalPrefs({ dayStartHour: '2' }).dayStartHour, 0);

  assert.equal(normalizePersonalPrefs({ focusDailyGoalMinutes: -30 }).focusDailyGoalMinutes, 0);
  assert.equal(normalizePersonalPrefs({ focusDailyGoalMinutes: 9999 }).focusDailyGoalMinutes, 600);
  assert.equal(normalizePersonalPrefs({ focusDailyGoalMinutes: 45.4 }).focusDailyGoalMinutes, 45);
  assert.equal(normalizePersonalPrefs({ focusDailyGoalMinutes: Number.NaN }).focusDailyGoalMinutes, 60);
});

test('invalid enum, boolean, and project id fields fall back safely', () => {
  const parsed = normalizePersonalPrefs({
    startOfWeek: 'friday',
    timeFormat: 'military',
    density: 'tiny',
    showNotePreview: 'yes',
    swipeLeft: 'archive',
    swipeRightPrimary: 'delete',
    swipeRightSecondary: 'complete',
    startupTab: 'settings',
    todayBadgeMode: 'count',
    todayHabitsPosition: 'middle',
    showTodayFocusStrip: 1,
    showAllDoneArt: 0,
    quickAddDefaultProjectId: '   ',
    quickAddKeepOpen: 'true',
    focusKeepAwake: null,
    focusDnd: 'yes',
    focusQuiet: 'silent',
    focusQuietBreaks: 'yes',
    focusQuietUntilRoutinesDone: 'yes',
    focusBlockUntilRoutinesDone: 1,
    focusSound: 'loud',
    focusOverlay: 2,
    singleKeyShortcuts: [],
  });
  assert.deepEqual(parsed, DEFAULT_PERSONAL_PREFS);
});

test('skincare startup maps to the habits list without changing other preferences', () => {
  assert.equal(parsePersonalPrefs('{"startupTab":"skin"}').startupTab, 'habits');
  assert.equal(normalizePersonalPrefs({ startupTab: 'skin', dayStartHour: 4 }).dayStartHour, 4);
});

test('a start-up tab saved as the retired 퀘스트 tab falls back to 오늘, keeping the other prefs', () => {
  const parsed = normalizePersonalPrefs({ startupTab: 'rpg', dayStartHour: 3 });
  assert.equal(parsed.startupTab, 'index');
  assert.equal(parsed.dayStartHour, 3);
  assert.equal(parsePersonalPrefs(JSON.stringify({ startupTab: 'rpg' })).startupTab, 'index');
});

test('quickAddPresets trims, deduplicates, caps length, and allows explicit empty array', () => {
  assert.deepEqual(normalizePersonalPrefs({ quickAddPresets: [] }).quickAddPresets, []);
  assert.deepEqual(
    normalizePersonalPrefs({ quickAddPresets: [' 오늘 ', '내일', '오늘', '', '   ', 42, null] }).quickAddPresets,
    ['오늘', '내일'],
  );
  // Corrupted array with no valid strings falls back to defaults.
  assert.deepEqual(
    normalizePersonalPrefs({ quickAddPresets: [1, null, '   '] }).quickAddPresets,
    [...DEFAULT_QUICK_ADD_PRESETS],
  );
  // Caps at 12 unique entries.
  const many = Array.from({ length: 20 }, (_, i) => `프리셋 ${i + 1}`);
  assert.equal(normalizePersonalPrefs({ quickAddPresets: many }).quickAddPresets.length, 12);
});

test('mergePersonalPrefs applies partial updates and re-validates values', () => {
  const updated = mergePersonalPrefs(DEFAULT_PERSONAL_PREFS, {
    timeFormat: '24h',
    dayStartHour: 9,
    quickAddDefaultProjectId: '  p-1  ',
  });
  assert.equal(updated.timeFormat, '24h');
  assert.equal(updated.dayStartHour, 5);
  assert.equal(updated.quickAddDefaultProjectId, 'p-1');
  assert.equal(updated.density, DEFAULT_PERSONAL_PREFS.density);
});

test('the old "all" badge mode reads as "overdue" (it always drew the same dot); unknown modes fall back', () => {
  assert.equal(DEFAULT_PERSONAL_PREFS.todayBadgeMode, 'overdue');
  assert.equal(normalizePersonalPrefs({ todayBadgeMode: 'all' }).todayBadgeMode, 'overdue');
  assert.equal(normalizePersonalPrefs({ todayBadgeMode: 'off' }).todayBadgeMode, 'off');
  assert.equal(normalizePersonalPrefs({ todayBadgeMode: 'count' }).todayBadgeMode, 'overdue');
  assert.equal(parsePersonalPrefs(JSON.stringify({ todayBadgeMode: 'all' })).todayBadgeMode, 'overdue');
});

test('the two left-swipe buttons never hold the same action', () => {
  assert.equal(normalizePersonalPrefs({ swipeRightPrimary: 'tomorrow', swipeRightSecondary: 'tomorrow' }).swipeRightSecondary, 'none');
  assert.equal(normalizePersonalPrefs({ swipeRightPrimary: 'focus', swipeRightSecondary: 'focus' }).swipeRightSecondary, 'none');
  // Both off is fine, and different actions are kept.
  assert.equal(normalizePersonalPrefs({ swipeRightPrimary: 'none', swipeRightSecondary: 'none' }).swipeRightSecondary, 'none');
  assert.equal(normalizePersonalPrefs({ swipeRightPrimary: 'schedule', swipeRightSecondary: 'tomorrow' }).swipeRightSecondary, 'tomorrow');
  // A merge that makes them equal clears the second one.
  const merged = mergePersonalPrefs(DEFAULT_PERSONAL_PREFS, { swipeRightPrimary: 'tomorrow', swipeRightSecondary: 'tomorrow' });
  assert.equal(merged.swipeRightPrimary, 'tomorrow');
  assert.equal(merged.swipeRightSecondary, 'none');
});

test('every live preference belongs to exactly one settings screen', () => {
  const seen = new Map<string, string>();
  for (const [group, keys] of Object.entries(PREF_GROUPS)) {
    for (const key of keys) {
      assert.ok(!seen.has(key), `${key} is in both ${seen.get(key)} and ${group}`);
      seen.set(key, group);
    }
  }
  for (const key of RETIRED_PREFS) assert.ok(!seen.has(key), `${key} is retired but still shown`);
  const all = Object.keys(DEFAULT_PERSONAL_PREFS).sort();
  assert.deepEqual([...seen.keys(), ...RETIRED_PREFS].sort(), all);
});

test('a group reset patches only that group, back to the defaults', () => {
  const custom = mergePersonalPrefs(DEFAULT_PERSONAL_PREFS, {
    dayStartHour: 3, timeFormat: '24h', todayBadgeMode: 'off', swipeLeft: 'focus', focusQuiet: 'off', density: 'compact',
  });
  assert.equal(groupIsDefault(custom, 'today'), false);
  const patch = groupDefaults('today');
  assert.deepEqual(Object.keys(patch).sort(), [...PREF_GROUPS.today].sort());
  const reset = mergePersonalPrefs(custom, patch);
  assert.equal(groupIsDefault(reset, 'today'), true);
  // Other screens' choices are untouched.
  assert.equal(reset.swipeLeft, 'focus');
  assert.equal(reset.focusQuiet, 'off');
  assert.equal(reset.density, 'compact');
  assert.equal(groupIsDefault(DEFAULT_PERSONAL_PREFS, 'gestures'), true);
});

test('completion effects survive reload and reset with appearance, existing preferences get the default', () => {
  const prior = parsePersonalPrefs('{"density":"compact"}');
  assert.equal(prior.completionEffect, 'ailey');
  const changed = mergePersonalPrefs(prior, { completionEffect: 'off' });
  assert.equal(parsePersonalPrefs(JSON.stringify(changed)).completionEffect, 'off');
  assert.equal(normalizePersonalPrefs({ completionEffect: 'bogus' }).completionEffect, 'ailey');
  assert.equal(mergePersonalPrefs(changed, groupDefaults('appearance')).completionEffect, 'ailey');
});
