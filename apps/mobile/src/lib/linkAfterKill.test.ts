import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const withLinkAfterKill = createRequire(import.meta.url)('../../plugins/withLinkAfterKill.cjs');
const activity = 'package com.ggumtak.dayframe\n\nclass MainActivity : ReactActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {\n  }\n}\n';
const run = async (contents: string): Promise<string> => {
  const { mods } = withLinkAfterKill({ name: 'app', slug: 'app' });
  return (await mods.android.mainActivity({ modResults: { contents }, modRequest: {} })).modResults.contents;
};

test('a link that comes before a screen runs is the one it starts from, also with React started by a widget', async () => {
  const once = await run(activity);
  assert.match(once, /if \(intent\.data != null && \(!wasInFront \|\| reactHost\?\.currentReactContext == null\)\) setIntent\(intent\)\n\s+super\.onNewIntent\(intent\)/);
  assert.match(once, /super\.onResume\(\)\n\s+wasInFront = true/);
  assert.equal(once.replace(/ {2}private var wasInFront[\s\S]*?\n {2}\}\n\n/, ''), activity);
  assert.equal(await run(once), once);
  assert.equal(await run(activity.replace(/\n/g, '\r\n')), once);
});

test('a MainActivity that Expo writes otherwise stops the build instead of losing the link', async () => {
  await assert.rejects(run('class MainActivity : AppCompatActivity() {\n}\n'));
  for (const other of ['fun onNewIntent', 'fun onResume']) await assert.rejects(run(activity.replace('fun onCreate', other)));
});

test('the app uses that plugin', () => {
  assert.match(readFileSync(new URL('../../app.config.ts', import.meta.url), 'utf8'), /'\.\/plugins\/withLinkAfterKill\.cjs'/);
});
