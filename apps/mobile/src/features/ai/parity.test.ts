import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { recordKeys } from '../sync/records.ts';
import { AI_SETTING_KEYS, COMMAND_KINDS } from './schemas.ts';

import { OPERATIONS } from '../../../../../packages/shared/operations.ts';

// E1: docs/action-parity.md must name every 에일리 command and every synced record key.
const doc = readFileSync(new URL('../../../../../docs/action-parity.md', import.meta.url), 'utf8');
const named = (name: string) => doc.includes('`' + name + '`');

test('action parity lists every 에일리 command', () => {
  for (const kind of COMMAND_KINDS) assert.ok(named(kind), 'missing command ' + kind);
});

test('action parity lists every synced record key', () => {
  for (const key of recordKeys) assert.ok(named(key), 'missing record ' + key);
});

test('the operations list and 에일리 know the same commands and settings', () => {
  const sides = OPERATIONS.flatMap(({ ai }) => 'commands' in ai ? [ai] : []);
  assert.deepEqual([...new Set(sides.flatMap(side => side.commands))].sort(), [...COMMAND_KINDS].sort());
  assert.deepEqual([...new Set(sides.flatMap(side => side.settings ?? []))].sort(), [...AI_SETTING_KEYS].sort());
});
