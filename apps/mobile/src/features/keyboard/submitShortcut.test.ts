import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decideSubmitShortcut, SUBMIT_SHORTCUT_GAP_MS, type SubmitShortcutState } from './submitShortcut.ts';
import type { HardwareKeyEvent } from './types.ts';

function key(overrides: Partial<HardwareKeyEvent> = {}): HardwareKeyEvent {
  return { key: 'enter', ctrl: true, alt: false, shift: false, meta: false, editing: true, repeat: false, modal: false, ...overrides };
}

function state(overrides: Partial<SubmitShortcutState> = {}): SubmitShortcutState {
  return { layer: 'screen', canSubmit: true, pending: false, now: 10_000, lastFiredAt: Number.NEGATIVE_INFINITY, ...overrides };
}

test('Ctrl+Enter and Cmd+Enter while typing submit', () => {
  assert.equal(decideSubmitShortcut(key(), state()), 'submit');
  assert.equal(decideSubmitShortcut(key({ ctrl: false, meta: true }), state()), 'submit');
});

test('other keys pass: plain Enter stays a newline, Space chords stay with the IME', () => {
  assert.equal(decideSubmitShortcut(key({ ctrl: false }), state()), 'pass');
  assert.equal(decideSubmitShortcut(key({ shift: true }), state()), 'pass');
  assert.equal(decideSubmitShortcut(key({ alt: true }), state()), 'pass');
  assert.equal(decideSubmitShortcut(key({ key: 'space' }), state()), 'pass');
  assert.equal(decideSubmitShortcut(key({ key: 'space', ctrl: false, shift: true }), state()), 'pass');
});

test('not typing in a field: left to the page', () => {
  assert.equal(decideSubmitShortcut(key({ editing: false }), state()), 'pass');
});

test('a page field ignores the key while a sheet or palette is open; a sheet field does not', () => {
  assert.equal(decideSubmitShortcut(key({ modal: true }), state()), 'pass');
  assert.equal(decideSubmitShortcut(key({ modal: true }), state({ layer: 'sheet' })), 'submit');
});

test('a field-bound shortcut only answers for its own field', () => {
  assert.equal(decideSubmitShortcut(key(), state({ fieldFocused: false })), 'pass');
  assert.equal(decideSubmitShortcut(key(), state({ fieldFocused: true })), 'submit');
});

test('same guard as the button: empty or saving consumes without sending', () => {
  assert.equal(decideSubmitShortcut(key(), state({ canSubmit: false })), 'swallow');
});

test('never sends twice: key repeat, a pending send, or a second dispatch right after', () => {
  assert.equal(decideSubmitShortcut(key({ repeat: true }), state()), 'swallow');
  assert.equal(decideSubmitShortcut(key(), state({ pending: true })), 'swallow');
  assert.equal(decideSubmitShortcut(key(), state({ lastFiredAt: 10_000 - 1 })), 'swallow');
  assert.equal(decideSubmitShortcut(key(), state({ lastFiredAt: 10_000 - SUBMIT_SHORTCUT_GAP_MS + 1 })), 'swallow');
  assert.equal(decideSubmitShortcut(key(), state({ lastFiredAt: 10_000 - SUBMIT_SHORTCUT_GAP_MS })), 'submit');
});
