import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { keepsOwnText, noteOpen, noteTyped, noteUse, somethingOpen, unsavedText, usedSince, whileBusy, workGoingOn } from './inUse.ts';

test('something is open until each of them is closed, and closing twice counts once', () => {
  const first = noteOpen(), second = noteOpen();
  first();
  first();
  assert.equal(somethingOpen(), true);
  second();
  assert.equal(somethingOpen(), false);
});

test('work counts until it ends, also when it fails', async () => {
  let finish = () => {};
  const picking = whileBusy(() => new Promise<void>((resolve) => { finish = resolve; }));
  const failing = whileBusy(async () => { throw new Error('no'); });
  await assert.rejects(failing);
  assert.equal(workGoingOn(), true);
  finish();
  await picking;
  assert.equal(workGoingOn(), false);
});

test('a use counts for the absence it ended, not for one that began later', () => {
  noteUse(1000);
  assert.equal(usedSince(900), true);
  assert.equal(usedSince(1001), false);
});

test('typed text counts while its box is on a screen', () => {
  const box = { isConnected: true };
  noteTyped({ target: box, nativeEvent: { text: 'a' } });
  assert.equal(unsavedText(), true);
  box.isConnected = false;
  assert.equal(unsavedText(), false);
});

test('a box that keeps its own text does not count, and hides no other box', () => {
  const change = { target: { isConnected: true }, nativeEvent: { text: 'a' } };
  keepsOwnText(change);
  noteTyped(change);
  assert.equal(unsavedText(), false);
  const other = { isConnected: true };
  noteTyped({ target: other, nativeEvent: { text: 'b' } });
  assert.equal(unsavedText(), true);
  other.isConnected = false;
});

test('a box that cannot say whether it is still there counts', () => {
  // Last in this file: nothing can take it back.
  noteTyped({ target: 12, nativeEvent: {} });
  assert.equal(unsavedText(), true);
});

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}
const files = sources(root).map((path) => ({ name: relative(root, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }));
const using = (what: RegExp) => files.filter(({ text }) => what.test(text)).map(({ name }) => name).sort();

test('Back is taken through onBack, so that whatever is open is known', () => {
  assert.deepEqual(using(/\bBackHandler\b/), ['backExit.ts', 'lib/back.ts'].sort());
});

test('a bare Modal reports that it is open: the shared Sheet by its toast host, the habit runner by itself', () => {
  assert.deepEqual(using(/import \{[^}]*\bModal\b[^}]*\} from 'react-native'/), ['components/ui.tsx', 'features/habits/RoutineRunner.tsx']);
});

test('a picker or permission question is known while it is in front of the app', () => {
  const known = new Set([
    // Runs inside whileBusy in useBackup.
    'features/backup/streamIO.ts',
    // Its update card says so by itself (`apkUpdate`).
    'features/update/installer.ts',
    // Only opens the phone's settings; nothing here waits for the answer.
    'app/settings/planning.tsx',
  ]);
  const calls = /\b(pickFileAsync|pickDirectoryAsync|requestPermissionsAsync|audio\.pick|startActivityAsync|launch\w+LibraryAsync|launchCameraAsync|getDocumentAsync)\(/;
  assert.deepEqual(using(calls).filter((name) => !known.has(name) && !/\bwhileBusy\(/.test(files.find((file) => file.name === name)!.text)), []);
});
