import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseDayTypeOperation } from './dayTypeCommands.ts';
import { COMMAND_SYSTEM } from './prompts.ts';
import { parseCommandReply } from './schemas.ts';
import type { Workspace } from './workspaceCommands.ts';

const calendar = { kinds: {}, week: {}, auto: [], custom: [{ id: 'c_day', label: '주간', icon: 'sunrise' as const }, { id: 'c_night', label: '야간' }],
  hiddenBuiltins: ['work' as const] };
const workspace = { dayData: { calendar, meta: {} }, habits: [], tasks: [], lists: [], filters: [] } as unknown as Workspace;

const parse = (kind: string, target_id: string, params: [string, string][]) => parseCommandReply(
  { reply: '', actions: [{ kind, target_id, params: params.map(([key, value]) => ({ key, value })) }] },
  { workspace, listNames: [], taskIds: [], habitIds: [], today: '2026-12-23' } as unknown as Parameters<typeof parseCommandReply>[1],
)?.actions[0]?.operation;

test('에일리 previews an added, renamed, reordered and restored day type', () => {
  assert.partialDeepStrictEqual(parse('add_day_type', '', [['title', '  휴가 '], ['day_icon', 'sun']]),
    { title: '휴가', edit: { action: 'add', name: '휴가', icon: 'sun' } });
  assert.partialDeepStrictEqual(parse('update_day_type', 'c_day', [['title', '낮 근무']]),
    { title: '주간 → 낮 근무', edit: { action: 'update', id: 'c_day', name: '낮 근무' } });
  assert.partialDeepStrictEqual(parse('update_day_type', 'c_night', [['day_icon', 'moon']]), { title: '야간', detail: '아이콘만 바뀌어요.' });
  assert.partialDeepStrictEqual(parse('reorder_day_types', '', [['ordered_ids', 'c_night']]), { detail: '야간 → 주간' });
  // Showing 출근하는 날 again changes what its weekdays are, so the preview has to say so.
  const restored = parse('restore_day_type', 'work', []) as { title: string; detail: string };
  assert.equal(restored.title, '출근하는 날');
  assert.match(restored.detail, /요일/);
});

test('에일리 drops a day type edit that is unknown, taken, too much or changes nothing', () => {
  assert.equal(parse('add_day_type', '', [['title', '주간']]), undefined, 'the name is taken');
  assert.equal(parse('add_day_type', '', [['title', '휴가'], ['day_icon', 'banana']]), undefined);
  assert.equal(parse('add_day_type', 'c_day', [['title', '휴가']]), undefined);
  assert.equal(parse('update_day_type', 'rest', [['title', '쉼']]), undefined, 'built-in names stay');
  assert.equal(parse('update_day_type', 'c_gone', [['title', '쉼']]), undefined);
  assert.equal(parse('update_day_type', 'c_day', [['title', '주간']]), undefined);
  assert.equal(parse('update_day_type', 'c_day', []), undefined);
  assert.equal(parse('reorder_day_types', '', [['ordered_ids', 'c_night,c_night']]), undefined);
  assert.equal(parse('reorder_day_types', '', [['ordered_ids', 'c_day,c_night']]), undefined);
  assert.equal(parse('restore_day_type', 'rest', []), undefined, 'it is shown already');
  assert.equal(parseDayTypeOperation('add_day_type', '', () => '휴가', () => true, undefined), null);
});

test('the instructions name every day type command', () => {
  for (const kind of ['add_day_type', 'update_day_type', 'reorder_day_types', 'restore_day_type']) assert.ok(COMMAND_SYSTEM.includes('`' + kind + '`'));
});
