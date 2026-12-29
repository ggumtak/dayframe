import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { recordKeys } from '../features/sync/records.ts';
import { deviceAccountKeys } from './deviceAccountKeys.ts';

const files = [new URL('../', import.meta.url), new URL('../../../../packages/shared/', import.meta.url)].flatMap(root =>
  readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.test\.|node_modules/.test(name))
    .map(name => ({ name, code: readFileSync(new URL(name.replaceAll('\\', '/'), root), 'utf8') })));

/** A key as written at the store: the text itself, or a constant, maybe of another file. */
function keyOf(written: string, code: string): string {
  const text = /^'([^']+)'$/.exec(written.trim())?.[1];
  if (text) return text;
  const constant = new RegExp(`const ${written.trim()}(?:: \\w+)? = ([^;]+);`);
  const value = (constant.exec(code) ?? files.map(file => constant.exec(file.code)).find(Boolean))?.[1];
  assert.ok(value, written);
  return keyOf(value, code);
}

test('every store of one account is a synced record or on the list that an account change removes', () => {
  const found = files.filter(({ name }) => !name.endsWith('localStore.ts') && !name.endsWith('draftStore.ts')).flatMap(({ name, code }) => [
    ...[...code.matchAll(/createLocalStore(?:<.*>)?\(\{([\s\S]*?)\n?\}\);/g)].filter(([, options]) => /accountScoped: true/.test(options))
      .map(([, options]) => /\bkey: ([^,]+),/.exec(options)![1]),
    ...[...code.matchAll(/createDraftStore<\w+>\(([^,]+),/g)].map(([, key]) => key),
    // A module that keeps its own row and forgets it itself.
    ...[...code.matchAll(/registerAccountStoreReset\(\(\) => (?:\{[^}]*?)?(?:return )?recordStorage\.removeItem\((\w+)\)/g)].map(([, key]) => key),
  ].map(key => ({ name, key: keyOf(key, code) })));
  // As many as say so: none was written in a way this test does not see.
  const said = files.filter(({ name }) => !/(local|draft)Store\.ts$/.test(name)).flatMap(({ code }) => code.match(/accountScoped: true|createDraftStore</g) ?? []);
  assert.equal(found.length, said.length + 2);
  for (const { name, key } of found) assert.ok(recordKeys.includes(key) !== deviceAccountKeys.includes(key), `${name}: ${key}`);
  assert.deepEqual([...deviceAccountKeys].sort(), found.map(({ key }) => key).filter(key => !recordKeys.includes(key)).sort());
});
