import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { lockText, resolutionFace, resolutionLabel, widgetResolution } from './resolution.ts';

const resolution = { text: '천천히, 끝까지.', yesterday: { '2026-12-29': '서두르다 멈췄다.' }, done: [] as string[] };
const at = (hour: number, day = '2026-12-29', dayStartHour = 0, done: string[] = []) =>
  resolutionFace({ signedIn: true, resolution: { ...resolution, done } }, day, hour, dayStartHour);

test('shows the 다짐 and yesterday’s line until 21:00, then asks', () => {
  assert.deepEqual(at(0), { kind: 'day', text: resolution.text, yesterday: '서두르다 멈췄다.' });
  assert.deepEqual(at(20), { kind: 'day', text: resolution.text, yesterday: '서두르다 멈췄다.' });
  assert.deepEqual(at(21), { kind: 'evening', text: resolution.text });
  assert.deepEqual(at(23), { kind: 'evening', text: resolution.text });
});

test('goes back to calm once the line is written, and asks again the next evening', () => {
  assert.equal(at(22, '2026-12-29', 0, ['2026-12-29']).kind, 'day');
  assert.equal(at(22, '2026-12-30', 0, ['2026-12-29']).kind, 'evening');
});

test('a day that ends after midnight keeps its evening until then', () => {
  assert.equal(at(1, '2026-12-29', 4).kind, 'evening');
  assert.equal(at(1, '2026-12-29', 4, ['2026-12-29']).kind, 'day');
  assert.deepEqual(at(4, '2026-12-30', 4), { kind: 'day', text: resolution.text, yesterday: null });
});

test('says when nobody is signed in or no 다짐 is chosen, also with a snapshot from an older app', () => {
  assert.deepEqual(resolutionFace({ signedIn: false, resolution }, '2026-12-29', 22, 0), { kind: 'signedOut' });
  assert.deepEqual(resolutionFace({ signedIn: true }, '2026-12-29', 22, 0), { kind: 'none' });
  assert.deepEqual(resolutionFace({ signedIn: true, resolution: null }, '2026-12-29', 9, 0), { kind: 'none' });
});

test('keeps tonight’s line for tomorrow, so the widget has it before the app is opened again', () => {
  const lines: Record<string, string> = { '2026-12-31': '어제 것', '2027-01-01': '오늘 저녁 것' };
  const kept = widgetResolution('2026-12-31', (day) => ({ text: '다짐', yesterday: lines[day] ?? null }), (day) => day === '2026-12-31');
  assert.deepEqual(kept, { text: '다짐', yesterday: lines, done: ['2026-12-31'] });
  assert.deepEqual(resolutionFace({ signedIn: true, resolution: kept }, '2027-01-01', 8, 0), { kind: 'day', text: '다짐', yesterday: '오늘 저녁 것' });
  assert.equal(widgetResolution('2026-12-31', () => null, () => false), null);
});

test('a day that comes back, after a flight west, is not asked about again', () => {
  const lines: Record<string, string> = { '2026-12-28': '일요일 것', '2026-12-29': '월요일 것' };
  // Published on Tuesday at 04:30 in Seoul; in Bangkok it is still Monday night, 02:30, for a day that starts at 04:00.
  const kept = widgetResolution('2026-12-29', (day) => ({ text: '다짐', yesterday: lines[day] ?? null }), (day) => day === '2026-12-28');
  assert.deepEqual(resolutionFace({ signedIn: true, resolution: kept }, '2026-12-28', 2, 4), { kind: 'day', text: '다짐', yesterday: '일요일 것' });
  assert.equal(resolutionFace({ signedIn: true, resolution: kept }, '2026-12-29', 22, 4).kind, 'evening');
});

test('the lock screen loses its sentence only when the owner took it back', () => {
  assert.equal(lockText({ text: '가' }, { id: 'a' }, undefined), '가');
  assert.equal(lockText(null, { id: null }, undefined), null);
  assert.equal(lockText(null, { id: 'a' }, 'a'), null);
  // Not read yet, never chosen, or chosen elsewhere with its words still to come.
  assert.equal(lockText(null, null, 'a'), undefined);
  assert.equal(lockText(null, { id: 'b' }, 'a'), undefined);
  assert.equal(lockText(null, { id: 'a' }, undefined), undefined);
});

test('every face has a label of its own, and only the 다짐 by day reads out a sentence', () => {
  const labels = [{ kind: 'signedOut' }, { kind: 'none' }, { kind: 'evening', text: '비밀' }].map((face) => resolutionLabel(face as never));
  assert.ok(labels.every((label) => label && !label.includes('비밀')));
  assert.equal(new Set(labels).size, 3);
  assert.match(resolutionLabel({ kind: 'day', text: '천천히', yesterday: null }), /천천히/);
});

test('the widgets hold no fragment, which the library calls as a function and fails on', () => {
  assert.doesNotMatch(readFileSync(new URL('./widgets.tsx', import.meta.url), 'utf8'), /<>|<(React\.)?Fragment/);
});
