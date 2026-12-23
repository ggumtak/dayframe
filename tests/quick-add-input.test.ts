import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyzeTask, type TaskToken } from '../apps/mobile/src/lib/shared.ts';
import {
  changeInput, deriveAppliedValues, editAnalysisLine, type InputState, keepLiteral, resetInput,
} from '../apps/mobile/src/features/quick-add/inputModel.ts';
import { applyScheduleWord, removeTokens } from '../apps/mobile/src/features/quick-add/suggest.ts';

const timezone = 'Asia/Seoul';
const single = { timezone, checklistMode: false };
const analyze = (text: string, literalTokens: TaskToken[] = []) =>
  analyzeTask({ text, timezone }, { draft: true, literalTokens });
const applyAll = (state: InputState, keys: string[]) => keys.reduce(changeInput, state);
const schedule = (token: TaskToken) => token.kind === 'date' || token.kind === 'time' || token.kind === 'recurrence';

test('rapid Hangul transitions finish empty', () => {
  const literal: TaskToken = { kind: 'recurrence', start: 0, end: 2, text: '매일' };
  const start: InputState = { text: '매일 경제', literalTokens: [literal] };
  // What a Korean IME reports while composing 오늘 and then backspacing everything, as React would
  // apply a batch of queued functional updates: each one from the state the previous one produced.
  const typed = ['매일 경제 ㅇ', '매일 경제 오', '매일 경제 온', '매일 경제 오느', '매일 경제 오늘', '매일 경제 오늘 '];
  const deleted = ['매일 경제 오늘', '매일 경제 오느', '매일 경제 오', '매일 경제 ', '매일 경제', '매일 경', '매일 ', '매일', '매', ''];
  let state = start;
  for (const key of [...typed, ...deleted]) {
    state = changeInput(state, key);
    // The keyboard's text is kept exactly: nothing is normalized or rewritten while composing.
    assert.equal(state.text, key);
    for (const t of state.literalTokens) assert.equal(state.text.normalize('NFC').slice(t.start, t.end), t.text);
  }
  assert.deepEqual(state, resetInput());
  assert.deepEqual(applyAll(start, [...typed, ...deleted]), resetInput());
  // The literal survives typing after it and is dropped once the word itself changes.
  assert.deepEqual(applyAll(start, typed).literalTokens, [literal]);
  assert.deepEqual(applyAll(start, ['매 경제']).literalTokens, []);
  // A blank field keeps no literals even when it still holds spaces.
  assert.deepEqual(changeInput(start, '  ').literalTokens, []);
  assert.equal(changeInput(start, start.text), start);
});

test('deleted schedule leaves no applied values', () => {
  const explicit = { defaultsToToday: true, undated: false };
  const full = '오늘 저녁 7시 회의 30분간 매일';
  const before = deriveAppliedValues(full, analyze(full), explicit);
  assert.equal(before.schedule, 'date-time');
  assert.ok(before.duration && before.repeat);
  assert.equal(before.defaultDate, null);

  // Backspacing through every token: nothing stays applied, the date falls back to the muted default.
  for (const text of ['오늘 저녁 7시 회의 30분간 매', '오늘 저녁 7시 회의 30분간', '오늘 저녁 7시 회의 ', '오늘 회의', '회의 ', '회의']) {
    const after = deriveAppliedValues(text, analyze(text), explicit);
    assert.equal(after.repeat, false, text);
    assert.equal(after.duration, text.includes('30분간'), text);
    assert.equal(after.schedule, text.includes('오늘') ? 'date-time' : null, text);
  }
  const plain = deriveAppliedValues('회의 ', analyze('회의 '), explicit);
  assert.deepEqual([plain.schedule, plain.tokens, plain.defaultDate], [null, [], 'default']);

  // A repeat alone implies a due date; deleting 매일 removes both.
  const repeating = deriveAppliedValues('회의 매일', analyze('회의 매일'), explicit);
  assert.deepEqual([repeating.schedule, repeating.repeat, repeating.defaultDate], ['recurrence', true, null]);
  const repeatGone = deriveAppliedValues('회의 매', analyze('회의 매'), explicit);
  assert.deepEqual([repeatGone.schedule, repeatGone.repeat, repeatGone.defaultDate], [null, false, 'default']);

  // An analysis of other text never shows: the chips follow the current text only.
  const stale = deriveAppliedValues('회의', analyze('회의 매일'), explicit);
  assert.deepEqual([stale.task, stale.tokens, stale.repeat], [null, [], false]);
  assert.equal(deriveAppliedValues('', undefined, explicit).task, null);

  // The chip's x removes the tokens through the parser and leaves the title.
  const cleared = editAnalysisLine({ text: full, literalTokens: [] }, single,
    (line, tokens) => removeTokens(line, tokens, (t) => t.kind !== 'priority'));
  assert.equal(cleared.text, '회의 ');
  const after = deriveAppliedValues(cleared.text, analyze(cleared.text), explicit);
  assert.deepEqual([after.schedule, after.duration, after.repeat], [null, false, false]);
});

test('NFD and emoji removal preserves title', () => {
  const nfd = '회의 😀 오늘 메모'.normalize('NFD');
  assert.notEqual(nfd, nfd.normalize('NFC'));
  // Parser offsets index the NFC text; cutting the raw NFD text with them would eat the syllables.
  const tokens = analyze(nfd).tokens;
  assert.notEqual(removeTokens(nfd, tokens, schedule).normalize('NFC'), '회의 😀 메모 ');

  const removed = editAnalysisLine({ text: nfd, literalTokens: [] }, single, (line, lineTokens) => removeTokens(line, lineTokens, schedule));
  assert.equal(removed.text, '회의 😀 메모 ');
  const applied = deriveAppliedValues(nfd, analyze(nfd), { defaultsToToday: false, undated: false });
  assert.deepEqual(applied.tokens.map((t) => t.text), ['오늘']);

  // Emoji (surrogate pairs) beside a token, and a checklist tail typed in NFD, stay untouched.
  const tail = '\n- 우유 🥛\n- 계란'.normalize('NFD');
  const checklist = editAnalysisLine({ text: '😀장보기 오늘 🛒' + tail, literalTokens: [] }, { timezone, checklistMode: true },
    (line, lineTokens) => removeTokens(line, lineTokens, schedule));
  assert.equal(checklist.text, '😀장보기 🛒' + tail);
});

test('defaults are not tokens', () => {
  const analysis = analyze('보고서 쓰기');
  const shown = deriveAppliedValues('보고서 쓰기', analysis, { defaultsToToday: true, undated: false });
  assert.deepEqual([shown.tokens, shown.schedule, shown.defaultDate], [[], null, 'default']);
  // 날짜 없음 is an explicit choice, shown as such; screens without a default show nothing.
  assert.equal(deriveAppliedValues('보고서 쓰기', analysis, { defaultsToToday: true, undated: true }).defaultDate, 'undated');
  assert.equal(deriveAppliedValues('보고서 쓰기', analysis, { defaultsToToday: false, undated: false }).defaultDate, null);
  // A typed date replaces the default rather than sitting beside it.
  const typed = deriveAppliedValues('보고서 쓰기 내일', analyze('보고서 쓰기 내일'), { defaultsToToday: true, undated: false });
  assert.deepEqual([typed.schedule, typed.defaultDate], ['date-time', null]);
  // Plain-text mode passes no analysis: only the default remains.
  assert.equal(deriveAppliedValues('보고서 쓰기 내일', undefined, { defaultsToToday: true, undated: false }).defaultDate, 'default');
});

test('explicit reminder survives unrelated edit', () => {
  const explicit = { defaultsToToday: true, undated: false, reminder: 30 as const };
  let state = resetInput('회의 저녁 7시');
  assert.equal(deriveAppliedValues(state.text, analyze(state.text), explicit).reminder, 30);
  state = changeInput(state, '회의 저녁 7시 자료 준비');
  assert.equal(deriveAppliedValues(state.text, analyze(state.text), explicit).reminder, 30);
  state = editAnalysisLine(state, single, (line, tokens) => removeTokens(line, tokens, (t) => t.kind === 'time'));
  const applied = deriveAppliedValues(state.text, analyze(state.text), explicit);
  assert.deepEqual([applied.schedule, applied.reminder], [null, 30]);
});

test('kept literals stay out of explicit edits and follow them', () => {
  const analysis = analyze('매일 경제 읽기');
  let state = keepLiteral(resetInput('매일 경제 읽기'), analysis.tokens[0]);
  assert.deepEqual(state.literalTokens.map((t) => t.text), ['매일']);
  // Removing every repeat leaves the kept word alone.
  assert.equal(editAnalysisLine(state, single, (line, tokens) => removeTokens(line, tokens, schedule)), state);
  state = editAnalysisLine(state, single, (line, tokens) => applyScheduleWord(line, '내일', 'date', tokens));
  assert.equal(state.text, '매일 경제 읽기 내일 ');
  assert.deepEqual(state.literalTokens.map((t) => [t.start, t.end]), [[0, 2]]);
  assert.equal(analyze(state.text, state.literalTokens).task.recurrence_rule, null);
  // A token from an older render no longer matches the text and is not kept.
  assert.equal(keepLiteral(resetInput('경제 매일'), analysis.tokens[0]).literalTokens.length, 0);
});

test('checklist first line and multiline bulk edits use the current lines', () => {
  const checklist = editAnalysisLine(resetInput('보고서 오늘\n- 표지\n- 오늘 회의록'), { timezone, checklistMode: true },
    (line, tokens) => removeTokens(line, tokens, schedule));
  assert.equal(checklist.text, '보고서\n- 표지\n- 오늘 회의록');
  const bulk = editAnalysisLine(resetInput('전화\n오늘 회의\n\n장보기'), single,
    (line, tokens) => applyScheduleWord(line, '내일', 'date', tokens));
  assert.equal(bulk.text, '전화 내일\n내일 회의\n\n장보기 내일');
  // A single line holding a newline is still one task, edited as a whole.
  assert.equal(editAnalysisLine(resetInput('회의 오늘\n'), single, (line, tokens) => removeTokens(line, tokens, schedule)).text, '회의 ');
  // Clearing the only content resets the literals.
  const gone = editAnalysisLine({ text: '오늘', literalTokens: [] }, single, (line, tokens) => removeTokens(line, tokens, schedule));
  assert.deepEqual(gone, resetInput(''));
});

test('with recognition off an explicit edit sees the line as typed and no tokens', () => {
  const seen: { line: string; count: number }[] = [];
  const state = changeInput({ text: '', literalTokens: [] }, '오늘 회의');
  const next = editAnalysisLine(state, { timezone: 'Asia/Seoul', checklistMode: false, plainText: true }, (line, tokens) => {
    seen.push({ line, count: tokens.length });
    return `${line} 내일`;
  });
  assert.deepEqual(seen, [{ line: '오늘 회의', count: 0 }]);
  assert.equal(next.text, '오늘 회의 내일');
});

test('with recognition off a bulk edit keeps date words in every line title', () => {
  const raw = '오늘 회의\n\n내일 장보기';
  const next = editAnalysisLine(resetInput(raw), { timezone: 'Asia/Seoul', checklistMode: false, plainText: true },
    (line, tokens) => removeTokens(line, tokens, schedule));
  assert.equal(next.text, raw);
});
