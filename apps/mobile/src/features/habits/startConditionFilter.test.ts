import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type HabitDayKind, isCompatibleParentDays } from './startConditionFilter.ts';

test('isCompatibleParentDays covers all 9 combinations of childDays x parentDays', () => {
  const cases: readonly [HabitDayKind, HabitDayKind, boolean][] = [
    // Work-day child: only work-day or everyday parents
    ['work', undefined, true],
    ['work', 'work', true],
    ['work', 'rest', false],
    // Rest-day child: only rest-day or everyday parents
    ['rest', undefined, true],
    ['rest', 'work', false],
    ['rest', 'rest', true],
    // Everyday child: any parent
    [undefined, undefined, true],
    [undefined, 'work', true],
    [undefined, 'rest', true],
  ];

  for (const [childDays, parentDays, expected] of cases) {
    assert.equal(
      isCompatibleParentDays(childDays, parentDays),
      expected,
      `childDays=${String(childDays)}, parentDays=${String(parentDays)}`,
    );
  }

  // Custom day categories (e.g. 짱, 주간, 비번) follow the same rule.
  assert.equal(isCompatibleParentDays('c_jjang', undefined), true);
  assert.equal(isCompatibleParentDays('c_jjang', 'c_jjang'), true);
  assert.equal(isCompatibleParentDays('c_jjang', 'c_off'), false);
  assert.equal(isCompatibleParentDays('c_jjang', 'work'), false);
  assert.equal(isCompatibleParentDays(undefined, 'c_jjang'), true);

  // Multi-select day categories are compatible whenever they share at least one day kind.
  assert.equal(isCompatibleParentDays(['c_jjang', 'c_day'], undefined), true);
  assert.equal(isCompatibleParentDays(['c_jjang', 'c_day'], 'c_jjang'), true);
  assert.equal(isCompatibleParentDays(['c_jjang', 'c_day'], ['c_day', 'c_off']), true);
  assert.equal(isCompatibleParentDays(['c_jjang', 'c_day'], 'c_off'), false);
  assert.equal(isCompatibleParentDays('c_day', ['c_jjang', 'c_day']), true);
});
