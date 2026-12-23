import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appsForPrompt } from './installedApps.ts';

const apps = Array.from({ length: 200 }, (_, i) => ({ package: 'com.app.n' + i, label: '앱 번호 ' + String(i).padStart(3, '0') }));

test('an app past the first 80 is offered when the request names it, whatever the spacing', () => {
  const list = appsForPrompt([...apps, { package: 'com.ridi.books', label: '리디 북스' }], '독서 습관에 리디북스 연결해 줘', new Set(), 80);
  assert.equal(list.length, 80);
  assert.equal(list[0].package, 'com.ridi.books');
  assert.deepEqual(list.slice(1), apps.slice(0, 79));
});

test('linked apps come before the rest and the order is otherwise the phone\'s', () => {
  const list = appsForPrompt(apps, '이 습관 앱 바꿔 줘', new Set(['com.app.n150']), 3);
  assert.deepEqual(list.map(app => app.package), ['com.app.n150', 'com.app.n0', 'com.app.n1']);
});

test('a one-letter label does not match every request', () => {
  assert.equal(appsForPrompt([...apps, { package: 'com.x', label: 'X' }], 'x에서 본 글', new Set(), 1)[0].package, 'com.app.n0');
});
