import { matchesCombo } from './normalize.ts';
import type { HardwareKeyEvent } from './types.ts';

/** Presses the visible screen's own add (+) button. Plain N does the same outside text fields (설정 → 키보드 단축키). */
export const ADD_SHORTCUT = 'ctrl+n';

/** A second press this soon is dropped, so a double press cannot open two screens before the first one shows. */
export const ADD_SHORTCUT_GAP_MS = 400;

export interface AddShortcutState {
  /** The screen is in front right now. A frozen, hidden tab may still be registered. */
  focused: boolean;
  /** The add button is on screen and enabled. */
  canAdd: boolean;
  /** Text being typed survives the button: it is what the button saves, or it stays in place under what opens. */
  typingSafe: boolean;
  now: number;
  lastFiredAt: number;
}

/** `pass`: not ours. `swallow`: ours, do nothing. `add`: press the button once. */
export function decideAddShortcut(event: HardwareKeyEvent, state: AddShortcutState): 'pass' | 'swallow' | 'add' {
  if (!state.focused || event.modal) return 'pass';
  if (!matchesCombo(event, ADD_SHORTCUT) && (event.editing || !matchesCombo(event, 'n'))) return 'pass';
  if (event.repeat || !state.canAdd || (event.editing && !state.typingSafe)) return 'swallow';
  return state.now - state.lastFiredAt < ADD_SHORTCUT_GAP_MS ? 'swallow' : 'add';
}
