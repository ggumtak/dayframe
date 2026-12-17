import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assignRowTracks,
  BASE_HOUR_HEIGHT,
  computeHourOffsets,
  estimatedTimelineMinutes,
  findNextFreeSlot,
  FOCUS_STRIP_HEIGHT,
  hourRowHeight,
  isTimelinePastDue,
  previewStartMinutes,
  sliceIntervalByHour,
  snapMinutesFromDrag,
  snapMinutesFromOffsets,
} from './timelineLayout.ts';

test('unestimated blocks and projected repeats contribute no phantom time', () => {
  assert.equal(estimatedTimelineMinutes([
    { task: { duration_minutes: null } }, { task: { duration_minutes: 45 } }, { task: { duration_minutes: 30 }, preview: true },
  ]), 45);
});

test('12:10 to 12:40 occupies strictly 10..40 minutes of hour 12 (16.67% left, 50% width)', () => {
  const slices = sliceIntervalByHour(12 * 60 + 10, 30);
  assert.equal(slices.length, 1);
  assert.equal(slices[0].hour, 12);
  assert.equal(slices[0].startInHour, 10);
  assert.equal(slices[0].endInHour, 40);
  assert.ok(Math.abs(slices[0].leftPct - (10 / 60) * 100) < 0.001);
  assert.ok(Math.abs(slices[0].widthPct - 50) < 0.001);
  assert.equal(slices[0].isFirst, true);
  assert.equal(slices[0].isLast, true);
});

test('9:30 for 15 minutes occupies strictly 30..45 minutes (50% left, 25% width)', () => {
  const slices = sliceIntervalByHour(9 * 60 + 30, 15);
  assert.equal(slices.length, 1);
  assert.equal(slices[0].hour, 9);
  assert.equal(slices[0].leftPct, 50);
  assert.equal(slices[0].widthPct, 25);
});

test('12:40 for 40 minutes splits across hour 12 (40..60) and hour 13 (0..20)', () => {
  const slices = sliceIntervalByHour(12 * 60 + 40, 40);
  assert.equal(slices.length, 2);
  assert.equal(slices[0].hour, 12);
  assert.equal(slices[0].startInHour, 40);
  assert.equal(slices[0].endInHour, 60);
  assert.equal(slices[0].isFirst, true);
  assert.equal(slices[0].isLast, false);
  assert.equal(slices[1].hour, 13);
  assert.equal(slices[1].startInHour, 0);
  assert.equal(slices[1].endInHour, 20);
  assert.equal(slices[1].isFirst, false);
  assert.equal(slices[1].isLast, true);
});

test('14:00 for 60 minutes fills 0..100% of hour 14 only', () => {
  const slices = sliceIntervalByHour(14 * 60, 60);
  assert.equal(slices.length, 1);
  assert.equal(slices[0].hour, 14);
  assert.equal(slices[0].leftPct, 0);
  assert.equal(slices[0].widthPct, 100);
});

test('clamps intervals past midnight at 24:00', () => {
  const slices = sliceIntervalByHour(23 * 60 + 45, 60);
  assert.equal(slices.length, 1);
  assert.equal(slices[0].hour, 23);
  assert.equal(slices[0].startInHour, 45);
  assert.equal(slices[0].endInHour, 60);
});

test('assignRowTracks stacks overlapping bars vertically and reuses tracks for sequential bars', () => {
  const tracked = assignRowTracks([
    { id: 'a', startInHour: 10, endInHour: 40 },
    { id: 'b', startInHour: 20, endInHour: 50 },
    { id: 'c', startInHour: 40, endInHour: 55 },
  ]);
  const byId = new Map(tracked.map((t) => [t.item.id, t]));
  assert.equal(byId.get('a')?.track, 0);
  assert.equal(byId.get('b')?.track, 1);
  assert.equal(byId.get('c')?.track, 0);
  assert.equal(byId.get('a')?.trackCount, 2);
});

test('hourRowHeight scales for stacked focus tracks with and without tasks', () => {
  assert.equal(hourRowHeight(0, 0), BASE_HOUR_HEIGHT);
  assert.equal(hourRowHeight(0, 1), BASE_HOUR_HEIGHT);
  assert.equal(hourRowHeight(0, 2), BASE_HOUR_HEIGHT + FOCUS_STRIP_HEIGHT + 4);
  assert.equal(hourRowHeight(1, 2), BASE_HOUR_HEIGHT + 2 * (FOCUS_STRIP_HEIGHT + 4));
});

test('computeHourOffsets accumulates variable row heights', () => {
  const heights = new Map<number, number>([
    [12, hourRowHeight(2, false)],
    [13, hourRowHeight(1, true)],
  ]);
  const { offsets, totalHeight } = computeHourOffsets([11, 12, 13], heights);
  assert.equal(offsets.get(11), 0);
  assert.equal(offsets.get(12), BASE_HOUR_HEIGHT);
  assert.equal(offsets.get(13), BASE_HOUR_HEIGHT + hourRowHeight(2, false));
  assert.equal(totalHeight, BASE_HOUR_HEIGHT + hourRowHeight(2, false) + hourRowHeight(1, true));
});

test('snapMinutesFromDrag maps horizontal delta to minutes and vertical delta to hours', () => {
  // Start at 12:10, drag right by half a 300px lane (+30m) and down by 1 row (+60m) -> 13:40
  assert.equal(snapMinutesFromDrag(12 * 60 + 10, 150, 56, 300, 56, 10, 0), 13 * 60 + 40);
  // Clamps to minMinutes
  assert.equal(snapMinutesFromDrag(6 * 60 + 10, -200, -100, 300, 56, 10, 6 * 60), 6 * 60);
});

test('snapMinutesFromOffsets maps dragged Y accurately across variable-height hour rows', () => {
  const visibleHours = [11, 12, 13, 14, 15];
  const heightsByHour = new Map<number, number>([
    [11, BASE_HOUR_HEIGHT], // 0..56
    [12, hourRowHeight(3, true)], // 56..208 (height 152: 3 tracks + focus strip)
    [13, hourRowHeight(2, false)], // 208..300 (height 92)
    [14, BASE_HOUR_HEIGHT], // 300..356
    [15, BASE_HOUR_HEIGHT], // 356..412
  ]);
  const { offsets } = computeHourOffsets(visibleHours, heightsByHour);

  // Starting from center of tall hour 12 (y=132): +70 still stays in hour 12 (202 < 208)
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 10, deltaX: 0, deltaY: 70, laneWidth: 300, visibleHours, offsets, heightsByHour, minMinutes: 11 * 60,
  }), 12 * 60 + 10);

  // +85 crosses into hour 13 (217 in [208, 300)) and +150px right adds +30m -> 13:40
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 10, deltaX: 150, deltaY: 85, laneWidth: 300, visibleHours, offsets, heightsByHour, minMinutes: 11 * 60,
  }), 13 * 60 + 40);

  // +190 crosses hour 13 (92dp) into hour 14 (322 in [300, 356)) -> 14:10
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 10, deltaX: 0, deltaY: 190, laneWidth: 300, visibleHours, offsets, heightsByHour, minMinutes: 11 * 60,
  }), 14 * 60 + 10);

  // Starting from a lower track inside tall hour 12 (startRowOffset = 110 -> y=166): +50 crosses into hour 13 (216)
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 10, deltaX: 0, deltaY: 50, laneWidth: 300, visibleHours, offsets, heightsByHour, startRowOffset: 110, minMinutes: 11 * 60,
  }), 13 * 60 + 10);

  // Dragging a continuation slice (rendered on hour 13 for a 12:40 task) down 1 row shifts start by +60m -> 13:40
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 40, anchorHour: 13, deltaX: 0, deltaY: 60, laneWidth: 300, visibleHours, offsets, heightsByHour, minMinutes: 11 * 60,
  }), 13 * 60 + 40);

  // Clamps cleanly at top (minMinutes) and bottom (23:50)
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 20, deltaX: -200, deltaY: -500, laneWidth: 300, visibleHours, offsets, heightsByHour, minMinutes: 11 * 60,
  }), 11 * 60);
  assert.equal(snapMinutesFromOffsets({
    startMinutes: 12 * 60 + 20, deltaX: 0, deltaY: 2000, laneWidth: 300, visibleHours, offsets, heightsByHour, minMinutes: 11 * 60,
  }), 15 * 60 + 20);
});

test('previewStartMinutes reads recurrence_local_time, skips all-day, and falls back to dueMinutes', () => {
  assert.equal(previewStartMinutes({ all_day: true, recurrence_local_time: '09:00:00' }, 540), null);
  assert.equal(previewStartMinutes({ all_day: false, recurrence_local_time: '09:30:00' }, 600), 9 * 60 + 30);
  assert.equal(previewStartMinutes({ all_day: false, recurrence_local_time: null }, 14 * 60 + 15), 14 * 60 + 15);
  assert.equal(previewStartMinutes({ all_day: false, recurrence_local_time: 'invalid' }, 600), 600);
});

test('isTimelinePastDue never flags future days, flags past days, and compares start vs now on today', () => {
  // Future day: never past due even for early morning tasks
  assert.equal(isTimelinePastDue(1, 8 * 60, 15 * 60), false);
  // Past day: always past due for open tasks
  assert.equal(isTimelinePastDue(-1, 22 * 60, 9 * 60), true);
  // Today: past due when start < nowMinutes
  assert.equal(isTimelinePastDue(0, 9 * 60, 10 * 60), true);
  assert.equal(isTimelinePastDue(0, 10 * 60, 10 * 60), false);
  assert.equal(isTimelinePastDue(0, 11 * 60, 10 * 60), false);
  // Post-midnight within dayStartHour: logical today's 22:00 has passed at 00:30
  assert.equal(isTimelinePastDue(0, 22 * 60, 30, true), true);
});

test('auto placement never wraps, overlaps, or moves to an earlier time', () => {
  assert.equal(findNextFreeSlot([], 1430), null);
  assert.equal(findNextFreeSlot([{ start: 540, duration: 900 }], 535), null);
  assert.equal(findNextFreeSlot([], 1390, 90), null);
  assert.equal(findNextFreeSlot([], 1405, 30), 1410);
  assert.equal(findNextFreeSlot([{ start: 550, duration: 30 }], 535), 600);
});

test('resize uses the hour of the handle and snaps the duration in five-minute increments', () => {
  const resize = (deltaX: number, deltaY = 0) => snapMinutesFromOffsets({
    startMinutes: 60, anchorHour: 14, laneWidth: 320, visibleHours: [14, 15],
    offsets: new Map([[14, 0], [15, 60]]), heightsByHour: new Map([[14, 60], [15, 60]]),
    deltaX, deltaY, snapMinutes: 5, minMinutes: 5,
  });
  assert.equal(resize(-84), 45);
  assert.equal(resize(84), 75);
  assert.equal(resize(-330), 5);
  assert.equal(resize(-84, 60), 105);
});
