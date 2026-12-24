import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const withoutGwpAsan = createRequire(import.meta.url)('../../plugins/withoutGwpAsan.cjs');

const manifest = (application: object) => ({
  manifest: { $: {}, 'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }], application: [{ $: application, activity: [] }] },
});
const main = { 'android:name': '.MainApplication', 'android:allowBackup': 'true' };

test('the memory sampler that crashes on the stacks of Hermes is off, and nothing else in the manifest changes', async () => {
  const { mods } = withoutGwpAsan({ name: 'app', slug: 'app' });
  const run = async (modResults: object) => (await mods.android.manifest({ modResults, modRequest: {} })).modResults;
  const off = manifest({ ...main, 'android:gwpAsanMode': 'never' });
  assert.deepEqual(await run(manifest(main)), off);
  assert.deepEqual(await run(manifest({ ...main, 'android:gwpAsanMode': 'always' })), off);
});

test('the app uses that plugin', () => {
  assert.match(readFileSync(new URL('../../app.config.ts', import.meta.url), 'utf8'), /'\.\/plugins\/withoutGwpAsan\.cjs'/);
});
