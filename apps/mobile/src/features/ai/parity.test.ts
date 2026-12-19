import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { recordKeys } from '../sync/records.ts';
import { COMMAND_KINDS } from './schemas.ts';

// E1: docs/action-parity.md must name every 에일리 command and every synced record key.
const doc = readFileSync(new URL('../../../../../docs/action-parity.md', import.meta.url), 'utf8');
const named = (name: string) => doc.includes('`' + name + '`');

test('action parity lists every 에일리 command', () => {
  for (const kind of COMMAND_KINDS) assert.ok(named(kind), 'missing command ' + kind);
});

test('action parity lists every synced record key', () => {
  for (const key of recordKeys) assert.ok(named(key), 'missing record ' + key);
});
