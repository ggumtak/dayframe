import { matchesCombo } from './normalize.ts';
import type { HardwareKeyEvent } from './types.ts';

/** Ctrl+Enter (Cmd+Enter on web) submits the field being typed in, like tapping its button. */
export const SUBMIT_SHORTCUT = 'mod+enter';

/** A second Ctrl+Enter this soon after a send is dropped (double dispatch, a held key the IME re-sends). */
export const SUBMIT_SHORTCUT_GAP_MS = 400;

/**
 * `screen`: a field on the page itself, ignored while a sheet, the palette, help or the drawer is open.
 * `sheet`: a field inside a `Sheet`, so it keeps working while its own sheet is the modal layer.
 */
export type SubmitShortcutLayer = 'screen' | 'sheet';

export interface SubmitShortcutState {
  layer: SubmitShortcutLayer;
  /** The button's own guard (text present, not saving), at the moment the key arrives. */
  canSubmit: boolean;
  /** Whether the field this shortcut belongs to has focus; `undefined` when any field on the surface counts. */
  fieldFocused?: boolean;
  /** A send is already scheduled and has not run yet. */
  pending: boolean;
  now: number;
  lastFiredAt: number;
}

/** `pass`: not ours, let other handlers see it. `swallow`: ours, do nothing. `submit`: run the button's action once. */
export type SubmitShortcutDecision = 'pass' | 'swallow' | 'submit';

export function decideSubmitShortcut(event: HardwareKeyEvent, state: SubmitShortcutState): SubmitShortcutDecision {
  if (!matchesCombo(event, SUBMIT_SHORTCUT)) return 'pass';
  if (state.layer === 'screen' && event.modal) return 'pass';
  // Only while typing: the key belongs to the field that has focus, not to the page.
  if (!event.editing) return 'pass';
  if (state.fieldFocused === false) return 'pass';
  if (event.repeat || state.pending || state.now - state.lastFiredAt < SUBMIT_SHORTCUT_GAP_MS) return 'swallow';
  return state.canSubmit ? 'submit' : 'swallow';
}
