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
});
