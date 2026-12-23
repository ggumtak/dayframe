import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ADD_SHORTCUT_GAP_MS, type AddShortcutState, decideAddShortcut } from './addShortcut.ts';
import { isSingleKeyShortcut } from './normalize.ts';
import type { HardwareKeyEvent } from './types.ts';

const press = (key: string, extra: Partial<HardwareKeyEvent> = {}): HardwareKeyEvent => ({
  key, ctrl: false, alt: false, shift: false, meta: false, editing: false, repeat: false, modal: false, ...extra,
});
const ctrlN = (extra: Partial<HardwareKeyEvent> = {}) => press('n', { ctrl: true, ...extra });
const screen = (extra: Partial<AddShortcutState> = {}): AddShortcutState => ({
  focused: true, canAdd: true, typingSafe: false, now: 1_000_000, lastFiredAt: Number.NEGATIVE_INFINITY, ...extra,
});

test('Ctrl+N and plain N press the visible add button', () => {
  assert.equal(decideAddShortcut(ctrlN(), screen()), 'add');
  assert.equal(decideAddShortcut(press('n'), screen()), 'add');
  for (const other of [press('n', { shift: true }), ctrlN({ shift: true }), press('n', { alt: true }), press('q'),
    press('a', { ctrl: true, shift: true })]) {
    assert.equal(decideAddShortcut(other, screen()), 'pass');
  }
  // Only the plain letter follows the single-key setting.
  assert.equal(isSingleKeyShortcut(press('n')), true);
  assert.equal(isSingleKeyShortcut(ctrlN()), false);
});

test('a hidden tab never answers, nor a page under a sheet', () => {
  assert.equal(decideAddShortcut(ctrlN(), screen({ focused: false })), 'pass');
  assert.equal(decideAddShortcut(ctrlN({ modal: true }), screen()), 'pass');
});

test('a hidden or disabled button does nothing', () => {
  assert.equal(decideAddShortcut(ctrlN(), screen({ canAdd: false })), 'swallow');
  assert.equal(decideAddShortcut(press('n'), screen({ canAdd: false })), 'swallow');
});

test('while typing, only a button that keeps the text runs, and N stays a letter', () => {
  assert.equal(decideAddShortcut(ctrlN({ editing: true }), screen()), 'swallow');
  assert.equal(decideAddShortcut(ctrlN({ editing: true }), screen({ typingSafe: true })), 'add');
  assert.equal(decideAddShortcut(press('n', { editing: true }), screen({ typingSafe: true })), 'pass');
});

test('holding or double pressing the key adds once', () => {
  assert.equal(decideAddShortcut(ctrlN({ repeat: true }), screen()), 'swallow');
  assert.equal(decideAddShortcut(ctrlN(), screen({ lastFiredAt: 1_000_000 - ADD_SHORTCUT_GAP_MS + 1 })), 'swallow');
  assert.equal(decideAddShortcut(ctrlN(), screen({ lastFiredAt: 1_000_000 - ADD_SHORTCUT_GAP_MS })), 'add');
});
