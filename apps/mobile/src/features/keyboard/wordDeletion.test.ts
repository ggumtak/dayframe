// Ctrl+Backspace / Ctrl+Delete on Android run natively (modules/hardware-keys, WordDeletion.java), before the IME sees
// the key. This compiles that exact Java file and runs it over the cases below, so the word rule is tested where it
// runs. Without a JDK (javac and java on PATH) the test is skipped; CI and the release build have one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SOURCE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../modules/hardware-keys/android/src/main/java/com/ggumtak/dayframe/hardwarekeys/WordDeletion.java',
);

const HARNESS = `package com.ggumtak.dayframe.hardwarekeys;
public final class WordDeletionCases {
  public static void main(String[] args) throws Exception {
    java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(System.in, "UTF-8"));
    StringBuilder out = new StringBuilder();
    for (String line; (line = in.readLine()) != null;) {
      if (line.isEmpty()) continue;
      String[] part = line.split(" ", -1);
      StringBuilder text = new StringBuilder();
      if (!part[2].isEmpty()) for (String unit : part[2].split(",")) text.append((char) Integer.parseInt(unit));
      int cursor = Integer.parseInt(part[1]);
      out.append(part[0].equals("B") ? WordDeletion.start(text, cursor) : WordDeletion.end(text, cursor)).append('\\n');
    }
    System.out.print(out);
  }
}
`;

type Case = readonly [direction: 'B' | 'F', before: string, after: string];

// `|` is the cursor. B = Ctrl+Backspace, F = Ctrl+Delete.
const CASES: readonly Case[] = [
  // Korean eojeol, one per press, trailing space goes with the word before it.
  ['B', '오늘은 일기를 썼다|', '오늘은 일기를 |'],
  ['B', '오늘은 일기를 |', '오늘은 |'],
  ['B', '오늘은|', '|'],
  // English and mixed Korean/English: a particle stays with its word.
  ['B', 'hello world|', 'hello |'],
  ['B', '오늘 API를|', '오늘 |'],
  ['B', '오늘은 Dayframe으로 정리했다.|', '오늘은 Dayframe으로 |'],
  // Punctuation belongs to the word it touches.
  ['B', 'foo, bar.|', 'foo, |'],
  ['B', 'foo, |', '|'],
  ['B', '정말?! |', '|'],
  // Several spaces go with the word before them.
  ['B', 'one   two   |', 'one   |'],
  ['B', '   |', '|'],
  // Inside a word: only the part before the cursor.
  ['B', 'hel|lo', '|lo'],
  ['B', '안녕하|세요', '|세요'],
  // Nothing before the cursor.
  ['B', '|abc', '|abc'],
  ['B', '|', '|'],
  // Line breaks: a break is its own step, and spaces after one stop at it.
  ['B', 'first\n|', 'first|'],
  ['B', 'first\n   |', 'first\n|'],
  ['B', 'first\r\n|', 'first|'],
  ['B', 'first\nsecond|', 'first\n|'],
  ['B', 'first\n\n|', 'first\n|'],
  ['B', 'first  \nsecond|', 'first  \n|'],
  // Emoji and other surrogate pairs are never split.
  ['B', 'a 😀👍🏽|', 'a |'],
  ['B', 'a 👨‍👩‍👧 b|', 'a 👨‍👩‍👧 |'],
  ['B', 'a 👨‍👩‍👧 |', 'a |'],
  ['B', '😀|', '|'],
  // Other spaces: tab, no-break space, ideographic space.
  ['B', '\t탭|', '\t|'],
  ['B', '가 나|', '가 |'],
  ['B', '가　나|', '가　|'],

  ['F', '|오늘은 일기를', '| 일기를'],
  ['F', '오늘은| 일기를', '오늘은|'],
  ['F', '|   two three', '| three'],
  ['F', 'he|llo world', 'he| world'],
  ['F', 'abc|', 'abc|'],
  ['F', 'end|\nnext', 'end|next'],
  ['F', 'end|\r\nnext', 'end|next'],
  ['F', 'end|   \nnext', 'end|\nnext'],
  ['F', '|😀👍🏽 a', '| a'],
  ['F', '|API를 썼다', '| 썼다'],
];

function hasJdk(): boolean {
  return ['javac', 'java'].every((tool) => spawnSync(tool, ['-version'], { stdio: 'ignore' }).status === 0);
}

function runJava(lines: readonly string[]): number[] {
  const dir = mkdtempSync(join(tmpdir(), 'word-deletion-'));
  try {
    const harness = join(dir, 'WordDeletionCases.java');
    writeFileSync(harness, HARNESS);
    const compiled = spawnSync('javac', ['-encoding', 'UTF-8', '-d', join(dir, 'out'), SOURCE, harness], { encoding: 'utf8' });
    assert.equal(compiled.status, 0, compiled.stderr);
    const ran = spawnSync('java', ['-cp', join(dir, 'out'), 'com.ggumtak.dayframe.hardwarekeys.WordDeletionCases'], {
      input: lines.join('\n') + '\n', encoding: 'utf8',
    });
    assert.equal(ran.status, 0, ran.stderr);
    return ran.stdout.trim().split('\n').map(Number);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const units = (text: string) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).join(',');

test('Ctrl+Backspace and Ctrl+Delete remove one whitespace-delimited word', { skip: !hasJdk() && 'no JDK on PATH' }, () => {
  const parsed = CASES.map(([direction, before, after]) => {
    const cursor = before.indexOf('|');
    return { direction, before, after, cursor, text: before.slice(0, cursor) + before.slice(cursor + 1) };
  });
  const extra = [
    { line: 'B 10 ' + units('abc'), expected: 0 }, // a cursor past the end is clamped
    { line: 'F -4 ' + units('ab cd'), expected: 2 }, // and one before the start too
  ];
  const results = runJava([...parsed.map((c) => `${c.direction} ${c.cursor} ${units(c.text)}`), ...extra.map((e) => e.line)]);

  parsed.forEach((c, index) => {
    const edge = results[index];
    const got = c.direction === 'B'
      ? c.text.slice(0, edge) + '|' + c.text.slice(c.cursor)
      : c.text.slice(0, c.cursor) + '|' + c.text.slice(edge);
    assert.equal(JSON.stringify(got), JSON.stringify(c.after), `${c.direction} ${JSON.stringify(c.before)}`);
  });
  extra.forEach((e, index) => assert.equal(results[parsed.length + index], e.expected, e.line));
});
