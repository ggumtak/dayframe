import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountDiaryStart } from '../../../../../packages/shared/diaryReading.ts';
import { acceptPreferences, joinPreference, preferencePatch, type PreferenceState, safeFields, splitPreference } from './preferenceFields.ts';

const personal = (value: object) => splitPreference('dayframe-personal-prefs-v1', JSON.stringify(value));
const theme = (value: string) => splitPreference('dayframe-theme', value);
const fresh = (): PreferenceState => ({ values: {}, pending: {}, revisions: {}, migrating: true });

test('an upgraded phone seeds its old tab order while the laptop keeps an established theme', () => {
  const tabs = splitPreference('dayframe-tab-bar-v1', '{"order":["diary","inbox"],"hidden":["focus"]}');
  const old = { ...fresh(), values: { ...tabs, ...theme('dark') } };
  const cloud = { df1_theme: '00000001:11111111|light' };
  const patch = preferencePatch(old, cloud, 'bbbbbbbb');
  assert.deepEqual(Object.keys(patch), Object.keys(tabs));
  const server = { ...cloud, ...patch };
  for (const device of [acceptPreferences(old, server, patch), acceptPreferences(fresh(), server, {})]) {
    assert.equal(joinPreference('dayframe-theme', device.values), 'light');
    assert.equal(joinPreference('dayframe-tab-bar-v1', device.values), '{"order":["diary","inbox"],"hidden":["focus"]}');
    assert.deepEqual(preferencePatch(device, server, 'aaaaaaaa'), {});
  }
});

test('offline edits survive restart, merge by field and are retained when changed during a request', () => {
  const pending = personal({ density: 'compact' });
  const local = JSON.parse(JSON.stringify({ values: pending, pending, revisions: {}, migrating: false }));
  const otherDevice = personal({ timeFormat: '24h' });
  const cloud = preferencePatch({ ...fresh(), values: otherDevice }, {}, 'bbbbbbbb');
  const sent = preferencePatch(local, cloud, 'aaaaaaaa');
  const changedDuringUpload = personal({ density: 'comfortable' });
  const result = acceptPreferences({ ...local, pending: changedDuringUpload }, { ...cloud, ...sent }, sent);
  assert.deepEqual(result.pending, changedDuringUpload);
  assert.deepEqual(result.values, { ...otherDevice, ...changedDuringUpload });
  const retry = preferencePatch(result, { ...cloud, ...sent }, 'aaaaaaaa');
  assert.deepEqual(acceptPreferences(result, { ...cloud, ...retry }, retry).pending, {});
});

test('only allowed preference fields cross the account boundary', () => {
  assert.deepEqual(splitPreference('dayframe-auth', 'secret'), {});
  assert.deepEqual(splitPreference('dayframe-ai-prefs-v1', '{"key":"secret","model":"x"}'), { df1_ai_prefs_v1_model: '"x"' });
  assert.deepEqual(safeFields({ email: 'x', df1_theme: 'system', df1_unknown: 'x' }), theme('system'));
});

test('the diary start date syncs, can be cleared, and the server reads what the app sent', () => {
  const key = 'dayframe-diary-observed-from';
  const set = splitPreference(key, '2026-11-02');
  const sent = preferencePatch({ ...fresh(), values: set, pending: set, migrating: false }, {}, 'aaaaaaaa');
  assert.equal(accountDiaryStart(sent), '2026-11-02');
  const other = acceptPreferences(fresh(), sent, {});
  assert.equal(joinPreference(key, other.values), '2026-11-02');
  const cleared = splitPreference(key, '');
  assert.deepEqual(cleared, { df1_diary_observed_from: '' });
  const patch = preferencePatch({ ...other, values: cleared, pending: cleared }, sent, 'bbbbbbbb');
  const server = { ...sent, ...patch };
  assert.equal(accountDiaryStart(server), '');
  assert.equal(joinPreference(key, acceptPreferences(other, server, {}).values), '');
  assert.equal(joinPreference(key, acceptPreferences(fresh(), {}, {}).values), null);
  // An older app drops the field it does not know, and sends nothing for it.
  assert.deepEqual(preferencePatch({ ...fresh(), migrating: false }, server, 'cccccccc'), {});
});

test('the next focus toggle travels as a preference, without a running timer or permission state', () => {
  const key = 'dayframe-focus-prefs';
  const values = splitPreference(key, JSON.stringify({ autoNextFocus: false, endsAt: 1, dndGranted: true }));
  assert.deepEqual(values, { df1_focus_prefs_autoNextFocus: 'false' });
  const sent = preferencePatch({ ...fresh(), values }, {}, 'aaaaaaaa');
  assert.equal(joinPreference(key, acceptPreferences(fresh(), sent, {}).values), '{"autoNextFocus":false}');
});

test('two simultaneous writes converge even if the backing service returned stale metadata', () => {
  const a = { ...fresh(), values: theme('dark'), pending: theme('dark') };
  const b = { ...fresh(), values: personal({ timeFormat: '24h' }), pending: personal({ timeFormat: '24h' }) };
  const writeA = preferencePatch(a, {}, 'aaaaaaaa');
  const writeB = preferencePatch(b, {}, 'bbbbbbbb');
  const seenA = acceptPreferences(a, writeA, writeA);
  const repair = preferencePatch(seenA, writeB, 'cccccccc');
  assert.deepEqual(repair, writeA);
  const repaired = { ...writeB, ...repair };
  const result = acceptPreferences(seenA, repaired, repair);
  assert.deepEqual(result.values, { ...a.values, ...b.values });
  assert.deepEqual(preferencePatch(result, repaired, 'aaaaaaaa'), {});
});
