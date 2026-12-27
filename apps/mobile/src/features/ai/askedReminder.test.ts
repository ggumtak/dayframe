import assert from 'node:assert/strict';
import { test } from 'node:test';

import { askedReminder } from './askedReminder.ts';

type Asked = Parameters<typeof askedReminder>[0];
const edit = (extra: Partial<Asked>): Asked => ({ kind: 'update_task', taskId: 't', date: null, minutes: null, recurrenceRule: null, reminderMinutes: null, ...extra });
const allDay = { due_at: '2026-12-28T00:00:00+09:00', minutes: null };

test('an all-day alert is named as one only where a single change settles that the task is all-day', () => {
  const lead = edit({ reminderMinutes: 1500 });
  assert.equal(askedReminder(lead, [lead], allDay), '하루 전 알림');
  // Two selected edits of one task: at 15:00, and 25 hours before. As main says it, in either order.
  const time = edit({ minutes: 900 });
  for (const proposal of [[time, lead], [lead, time]]) assert.equal(askedReminder(lead, proposal, allDay), '1일 1시간 전 알림');
  // Neither an edit of another task nor a new task changes this one. Anything else might.
  assert.equal(askedReminder(lead, [lead, edit({ taskId: 'other', minutes: 900 }), edit({ kind: 'add_task', taskId: null })], allDay), '하루 전 알림');
  assert.equal(askedReminder(lead, [lead, edit({ kind: 'reschedule_overdue', taskId: null })], allDay), '1일 1시간 전 알림');
  // A task the phone does not have, one with a time, and one without a day.
  assert.equal(askedReminder(lead, [lead]), '1일 1시간 전 알림');
  assert.equal(askedReminder(lead, [lead], { ...allDay, minutes: 900 }), '1일 1시간 전 알림');
  assert.equal(askedReminder(lead, [lead], { due_at: null, minutes: null }), '1일 1시간 전 알림');
  // The change itself takes the time away, or gives one.
  const cleared = edit({ minutes: 'clear', reminderMinutes: 30 }), given = edit({ minutes: 900, reminderMinutes: 30 });
  assert.equal(askedReminder(cleared, [cleared], { ...allDay, minutes: 900 }), '알림');
  assert.equal(askedReminder(cleared, [cleared], { due_at: null, minutes: null }), '알림');
  assert.equal(askedReminder(given, [given], allDay), '30분 전 알림');
  assert.equal(askedReminder(time, [time], allDay), null);
});

test('a new task settles its own time, also beside a change of the all-day hour', () => {
  const add = edit({ kind: 'add_task', taskId: null, date: '2026-12-29', reminderMinutes: 30 });
  assert.equal(askedReminder(add, [edit({ kind: 'update_setting', taskId: null }), add]), '알림');
  assert.equal(askedReminder({ ...add, minutes: 900 }, [add]), '30분 전 알림');
  assert.equal(askedReminder({ ...add, date: null }, [add]), '30분 전 알림');
});
