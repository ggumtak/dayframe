import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keepSubjectLinks, withAskedApp } from './subjectApps.ts';

const before = [
  { name: '일본어 단어', minutes: 25, app: 'com.ichi2.anki', appLabel: 'AnkiDroid' },
  { name: '독서', minutes: 25, habitId: 'h1', app: 'com.ridi.books', appLabel: '리디' },
  { name: '글쓰기', minutes: 25 },
];

test('a 과목 rewritten by name keeps its own app and habit when lengths or order change', () => {
  assert.deepEqual(keepSubjectLinks([{ name: '독서', minutes: 40 }, { name: ' 일본어  단어 ' }], before), [
    { name: '독서', minutes: 40, habitId: 'h1', app: 'com.ridi.books', appLabel: '리디' },
    { name: ' 일본어  단어 ', app: 'com.ichi2.anki', appLabel: 'AnkiDroid' },
  ]);
});

test('its own app wins over the one the habit of the same name opens', () => {
  assert.equal(keepSubjectLinks([{ name: '독서', habitId: 'h1', app: 'com.other' }], before)[0].app, 'com.ridi.books');
});

test('a new, renamed or plain 과목 never borrows another one\'s app', () => {
  assert.deepEqual(keepSubjectLinks([{ name: '영어', minutes: 25 }, { name: '글쓰기', app: 'com.habit' }], before), [
    { name: '영어', minutes: 25 }, { name: '글쓰기', app: 'com.habit' },
  ]);
  assert.deepEqual(keepSubjectLinks([{ name: '독서' }]), [{ name: '독서' }]);
});

test('a link to a habit that is gone gives way to the live habit of the same name', () => {
  const previous = [{ name: '독서', habitId: 'old', app: 'com.ridi' }];
  const live = (id: string) => id === 'new';
  assert.deepEqual(keepSubjectLinks([{ name: '독서', habitId: 'new' }], previous, live), [{ name: '독서', habitId: 'new', app: 'com.ridi' }]);
  assert.equal(keepSubjectLinks([{ name: '독서' }], previous, live)[0].habitId, 'old', 'nothing better was found');
  assert.equal(keepSubjectLinks([{ name: '독서', habitId: 'new' }], previous, () => true)[0].habitId, 'old');
});

test('an app asked for replaces the kept one, and clear takes it away', () => {
  assert.deepEqual(withAskedApp(before[1], { name: '독서', app: 'com.new', appLabel: '새 앱' }), { ...before[1], app: 'com.new', appLabel: '새 앱' });
  assert.deepEqual(withAskedApp(before[1], { name: '독서', app: 'com.new' }), { name: '독서', minutes: 25, habitId: 'h1', app: 'com.new' });
  assert.deepEqual(withAskedApp(before[1], { name: '독서', app: 'clear' }), { name: '독서', minutes: 25, habitId: 'h1' });
  assert.equal(withAskedApp(before[1], { name: '독서' }), before[1]);
});
