import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const modules = fileURLToPath(new URL('../../modules/', import.meta.url));

/** Every notification, request and job number a native module of the app names, with where. */
function nativeIds() {
  const found: { id: number; name: string }[] = [];
  for (const module of readdirSync(modules)) {
    let files: string[];
    try { files = readdirSync(modules + module + '/android/src/main/java', { recursive: true }) as string[]; } catch { continue; }
    for (const file of files.filter(f => f.endsWith('.kt'))) {
      const text = readFileSync(modules + module + '/android/src/main/java/' + file, 'utf8');
      const at = module + '/' + file.split(/[\\/]/).at(-1)!;
      const named = [...text.matchAll(/const val (\w+) = (42\d{3})\b/g)];
      for (const [, name, id] of named) found.push({ id: +id, name: at + ' ' + name });
      // Written in place, one number is one use.
      const rest = named.reduce((left, [all]) => left.replace(all, ''), text);
      for (const id of new Set(rest.match(/\b42\d{3}\b/g))) found.push({ id: +id, name: at });
    }
  }
  return found.sort((a, b) => a.id - b.id);
}

test('no two notifications or pending intents of the native modules share a number', () => {
  const ids = nativeIds();
  const names = new Map<number, string[]>();
  for (const { id, name } of ids) names.set(id, [...names.get(id) ?? [], name]);
  assert.deepEqual([...names].filter(([, uses]) => uses.length > 1), []);
  // The scan sees them: this module's list, complete.
  assert.deepEqual(ids.filter(({ name }) => name.startsWith('focus-live-notification/')).map(({ id }) => id), [
    42077, 42078, 42079, 42080, 42081, 42082, 42100, 42101, 42102, 42103, 42104, 42105, 42106, 42107, 42108, 42109, 42110, 42111, 42112, 42113, 42114, 42115, 42116,
  ]);
});
