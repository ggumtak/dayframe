import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  alertPreview, allDayLeadLabel, askedReminderLabel, cleanReminder, joinLead, leadAhead, leadLabel, reminderSummary, splitLead, taskReminderBadge,
} from './lead.ts';
import { alertTime, defaultReminderSettings, planReminders, type ReminderTask } from './plan.ts';

const now = Date.parse('2026-11-24T03:00:00Z'); // Tuesday 12:00 in Seoul

test('lead labels read naturally for presets, stored values and custom amounts', () => {
  assert.equal(leadLabel(0), '정시');
  assert.equal(leadLabel(5), '5분 전');
  assert.equal(leadLabel(10), '10분 전'); // stored by older versions
  assert.equal(leadLabel(60), '1시간 전');
  assert.equal(leadLabel(90), '1시간 30분 전');
  assert.equal(leadLabel(1440), '1일 전');
  assert.equal(leadLabel(1440 + 125), '1일 2시간 5분 전');
  assert.equal(leadAhead(30), '30분 후');
  assert.equal(leadAhead(60), '1시간 후');
  assert.equal(allDayLeadLabel(0, 9), '오전 9시');
  assert.equal(allDayLeadLabel(1440, 9), '하루 전 오전 9시');
  assert.equal(allDayLeadLabel(2 * 1440, 20), '2일 전 오후 8시');
  // A lead left over from when the task had a time still rings on its day.
  assert.equal(allDayLeadLabel(30, 8), '오전 8시');
});

test('an alert asked of 에일리 for an all-day task names neither minutes nor an hour that the same proposal can change', () => {
  assert.deepEqual([30, 0].map(lead => askedReminderLabel(lead, false)), ['30분 전 알림', '정시 알림']);
  assert.deepEqual([0, 30, 1439, 1440, 3000].map(lead => askedReminderLabel(lead, true)), ['알림', '알림', '알림', '하루 전 알림', '2일 전 알림']);
  assert.equal(askedReminderLabel('off', true), '알림 꺼짐');
  // The words stay true whichever hour the settings end up with: it rings on that many days before.
  const task = { all_day: true, timezone: 'Asia/Seoul' };
  for (const allDayHour of [9, 17]) {
    const at = alertTime(task, '2026-12-28T00:00:00+09:00', { leadMinutes: 0, allDayHour }, 1440);
    assert.equal(at, Date.parse(`2026-12-27T${String(allDayHour).padStart(2, '0')}:00:00+09:00`));
  }
});

test('custom leads split into days, hours and minutes and back', () => {
  assert.deepEqual(splitLead(1440 + 125), { days: 1, hours: 2, minutes: 5 });
  assert.equal(joinLead({ days: 1, hours: 2, minutes: 5 }), 1440 + 125);
  assert.equal(joinLead({ days: 0, hours: -1, minutes: 0 }), 0);
  assert.equal(joinLead({ days: 99, hours: 0, minutes: 0 }), 30 * 1440);
});

test('stored values migrate unchanged and junk is dropped', () => {
  for (const value of [0, 5, 10, 30, 60, 'off'] as const) assert.equal(cleanReminder(value), value);
  assert.equal(cleanReminder(2880), 2880);
  assert.equal(cleanReminder(12.6), 13);
  assert.equal(cleanReminder(-5), 0);
  assert.equal(cleanReminder('soon'), undefined);
  assert.equal(cleanReminder(null), undefined);
  assert.equal(cleanReminder(Number.NaN), undefined);
});

test('the summary follows the task, then the settings', () => {
  const settings = defaultReminderSettings;
  assert.deepEqual(reminderSummary(undefined, settings, false), { label: '정시 알림', off: false });
  assert.deepEqual(reminderSummary(10, settings, false), { label: '10분 전', off: false });
  assert.deepEqual(reminderSummary(1440, settings, false), { label: '1일 전', off: false });
  assert.deepEqual(reminderSummary('off', settings, false), { label: '알림 꺼짐', off: true });
  assert.deepEqual(reminderSummary(1440, settings, true), { label: '하루 전 오전 9시', off: false });
  assert.deepEqual(reminderSummary(undefined, { ...settings, allDayHour: null }, true), { label: '알림 없음', off: true });
  assert.deepEqual(reminderSummary(30, { ...settings, enabled: false }, false), { label: '알림 꺼짐', off: true });
});

test('alert moments: leads of a day or more, all-day days before, and the preview line', () => {
  const timed = { all_day: false, timezone: 'Asia/Seoul' };
  const due = '2026-11-24T09:00:00Z'; // 18:00 in Seoul
  assert.equal(alertPreview(alertTime(timed, due, defaultReminderSettings, 15), 'Asia/Seoul', now), '11월 24일 오후 5:45에 알림');
  assert.equal(alertPreview(alertTime(timed, due, defaultReminderSettings, 1440), 'Asia/Seoul', now), '11월 23일 오후 6:00에 알림 · 이미 지난 시간이라 울리지 않아요');
  assert.match(alertPreview(alertTime(timed, due, defaultReminderSettings, 1440), 'Asia/Seoul', now, true)!, /다음 반복부터/);
  assert.equal(alertPreview(alertTime(timed, '2027-01-02T00:00:00Z', defaultReminderSettings, 1440 + 60), 'Asia/Seoul', now), '2027년 1월 1일 오전 8:00에 알림');
  const allDay = { all_day: true, timezone: 'Asia/Seoul' };
  const day = '2026-11-26T15:00:00Z'; // 2026-11-27 in Seoul
  assert.equal(alertPreview(alertTime(allDay, day, defaultReminderSettings), 'Asia/Seoul', now), '11월 27일 오전 9:00에 알림');
  assert.equal(alertPreview(alertTime(allDay, day, defaultReminderSettings, 1440), 'Asia/Seoul', now), '11월 26일 오전 9:00에 알림');
  assert.equal(alertTime(allDay, day, { ...defaultReminderSettings, allDayHour: null }, 1440), null);
  assert.equal(alertPreview(null, 'Asia/Seoul', now), null);
});

test('the planner rings a day early, skips alerts already past, and keeps later repeats', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const task: ReminderTask = {
    id, title: 'x', due_at: '2026-11-26T09:00:00Z', all_day: false, timezone: 'Asia/Seoul', completed_at: null, recurrence_rule: null,
  };
  const daily = (_task: ReminderTask, after: string) => new Date(Date.parse(after) + 86_400_000).toISOString();
  const kst = (at: number) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16);
  assert.deepEqual(planReminders([task], defaultReminderSettings, now, daily, { leadFor: () => 1440 }).map((item) => kst(item.at)), ['2026-11-25 18:00']);
  // Due tomorrow 18:00 with a two-day lead: the alert would have been yesterday, so nothing fires late.
  const soon = { ...task, due_at: '2026-11-25T09:00:00Z' };
  assert.deepEqual(planReminders([soon], defaultReminderSettings, now, daily, { leadFor: () => 2880 }), []);
  // A daily repeat skips the passed alert and still holds the full set of following ones.
  const repeating = { ...soon, recurrence_rule: 'FREQ=DAILY' };
  assert.deepEqual(planReminders([repeating], defaultReminderSettings, now, daily, { leadFor: () => 2880 }).map((item) => kst(item.at)),
    ['2026-11-24 18:00', '2026-11-25 18:00', '2026-11-26 18:00', '2026-11-27 18:00']);
  // An all-day task set to N days before rings at the settings hour of that day.
  const allDay = { ...task, all_day: true, due_at: '2026-11-26T15:00:00Z' };
  assert.deepEqual(planReminders([allDay], defaultReminderSettings, now, daily, { leadFor: () => 1440 }).map((item) => kst(item.at)), ['2026-11-26 09:00']);
  assert.deepEqual(planReminders([allDay], defaultReminderSettings, now, daily, { leadFor: () => 30 }).map((item) => kst(item.at)), ['2026-11-27 09:00']);
  const nextWeekAllDay = { ...task, all_day: true, due_at: '2026-11-29T15:00:00Z' }; // 2026-11-30 in Seoul
  assert.deepEqual(planReminders([nextWeekAllDay], defaultReminderSettings, now, daily, { leadFor: () => 5 * 1440 }).map((item) => kst(item.at)), ['2026-11-25 09:00']);
});

test('taskReminderBadge shows upcoming alerts, hides past/overdue ones, and keeps default all-day rows quiet', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const futureTimed: ReminderTask = {
    id, title: 'x', due_at: '2026-11-26T09:00:00Z', all_day: false, timezone: 'Asia/Seoul', completed_at: null, recurrence_rule: null,
  };
  const pastTimed: ReminderTask = { ...futureTimed, due_at: '2026-11-24T01:00:00Z' }; // 10:00 KST, before 12:00 now
  const imminentTimed: ReminderTask = { ...futureTimed, due_at: '2026-11-24T03:10:00Z' }; // 12:10 KST
  const futureAllDay: ReminderTask = { ...futureTimed, all_day: true, due_at: '2026-11-26T15:00:00Z' }; // 2026-11-27 KST
  const tomorrowAllDay: ReminderTask = { ...futureTimed, all_day: true, due_at: '2026-11-24T15:00:00Z' }; // 2026-11-25 KST

  // Future timed tasks: active by default, label only when custom override differs from default lead.
  assert.deepEqual(taskReminderBadge(futureTimed, defaultReminderSettings, undefined, now), { active: true });
  assert.deepEqual(taskReminderBadge(futureTimed, defaultReminderSettings, 0, now), { active: true });
  assert.deepEqual(taskReminderBadge(futureTimed, defaultReminderSettings, 30, now), { active: true, label: '30분 전' });
  assert.deepEqual(taskReminderBadge(futureTimed, { ...defaultReminderSettings, leadMinutes: 15 }, 0, now), { active: true, label: '정시' });
  assert.deepEqual(taskReminderBadge(futureTimed, defaultReminderSettings, 'off', now), { active: false });
  assert.deepEqual(taskReminderBadge(futureTimed, { ...defaultReminderSettings, enabled: false }, 30, now), { active: false });
  assert.deepEqual(taskReminderBadge({ ...futureTimed, completed_at: '2026-11-24T02:00:00Z' }, defaultReminderSettings, undefined, now), { active: false });
  assert.deepEqual(taskReminderBadge({ ...futureTimed, due_at: null }, defaultReminderSettings, undefined, now), { active: false });

  // Past/overdue timed tasks or tasks whose lead window has already elapsed stay quiet.
  assert.deepEqual(taskReminderBadge(pastTimed, defaultReminderSettings, undefined, now), { active: false });
  assert.deepEqual(taskReminderBadge(imminentTimed, defaultReminderSettings, 30, now), { active: false });
  assert.deepEqual(taskReminderBadge(imminentTimed, { ...defaultReminderSettings, leadMinutes: 15 }, undefined, now), { active: false });

  // All-day tasks stay quiet by default, showing a badge only when a custom day-before lead will still fire.
  assert.deepEqual(taskReminderBadge(futureAllDay, defaultReminderSettings, undefined, now), { active: false });
  assert.deepEqual(taskReminderBadge(futureAllDay, defaultReminderSettings, 0, now), { active: false });
  assert.deepEqual(taskReminderBadge(futureAllDay, defaultReminderSettings, 30, now), { active: false });
  assert.deepEqual(taskReminderBadge(futureAllDay, defaultReminderSettings, 1440, now), { active: true, label: '하루 전' });
  assert.deepEqual(taskReminderBadge(futureAllDay, defaultReminderSettings, 2 * 1440, now), { active: true, label: '2일 전' });
  assert.deepEqual(taskReminderBadge(futureAllDay, { ...defaultReminderSettings, allDayHour: null }, 1440, now), { active: false });
  // Tomorrow's all-day task with 하루 전 would have rung today at 09:00 KST (< 12:00 now), so no misleading bell.
  assert.deepEqual(taskReminderBadge(tomorrowAllDay, defaultReminderSettings, 1440, now), { active: false });
});
