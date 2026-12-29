import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, findNodeHandle, PermissionsAndroid, Platform, TextInput, type TextInputInstance } from 'react-native';

import { showCopied } from '@/lib/copiedToast';
import { noteOpen, onCovered, whileBusy } from '@/lib/inUse';
import { showToast } from '@/lib/toast';

import native from '../../../modules/voice-input';
import { voiceCopy } from './copy';
import { createVoice, type VoiceState, type VoiceTarget } from './voice';

/** Of this phone, not of the account: it says which recogniser this phone uses. */
const TOLD_KEY = 'dayframe-voice-told';
const AWAKE = 'dayframe-voice';

async function permission(): Promise<'granted' | 'denied' | 'blocked'> {
  if (Platform.OS !== 'android') return 'granted';
  const answer = await whileBusy(() => PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO));
  return answer === 'granted' ? 'granted' : answer === 'never_ask_again' ? 'blocked' : 'denied';
}

export async function copySpoken(words: string): Promise<void> {
  try {
    await Clipboard.setStringAsync(words);
    showCopied(voiceCopy.copied);
  } catch {
    showToast('복사하지 못했어요.', { tone: 'error' });
  }
}

/** Null where the app was built without the module, and on the web: then nothing about speaking is shown. */
export const voice = native && createVoice({
  native,
  permission,
  told: async () => await AsyncStorage.getItem(TOLD_KEY).catch(() => null) === '1',
  setTold: () => { void AsyncStorage.setItem(TOLD_KEY, '1').catch(() => {}); },
  front: () => new Promise((done) => {
    if (AppState.currentState === 'active') return done(true);
    const end = (now: boolean) => {
      clearTimeout(timer);
      change.remove();
      done(now);
    };
    const change = AppState.addEventListener('change', (now) => { if (now === 'active') end(true); });
    const timer = setTimeout(end, 3000, false);
  }),
  hold: noteOpen,
  awake: () => {
    activateKeepAwakeAsync(AWAKE).catch(() => {});
    return () => { deactivateKeepAwake(AWAKE).catch(() => {}); };
  },
  lost: (words, unsent) => {
    const tell = () => showToast(unsent ? voiceCopy.unsent : voiceCopy.left, { actionLabel: voiceCopy.copy, onAction: () => void copySpoken(words) });
    if (AppState.currentState === 'active') return tell();
    // Seen once the owner is back.
    const back = AppState.addEventListener('change', (now) => {
      if (now !== 'active') return;
      back.remove();
      tell();
    });
  },
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});

if (voice) {
  AppState.addEventListener('change', (now) => { if (now === 'background') voice.away(); });
  onCovered(() => voice.away(true));
}

/** The tag of a mounted box. On the web (previews) the element itself stands for it. */
function tagOf(input: TextInputInstance | null): number | null {
  if (!input) return null;
  return Platform.OS === 'web' ? input as unknown as number : findNodeHandle(input) ?? null;
}

/** `onFocus` of the root view, which gets it from every text box, and on some phones from buttons too. */
export function noteTextFocus(): void {
  if (!voice?.busy()) return;
  const { State } = TextInput;
  // The web has only the older name.
  const input = Platform.OS === 'web' ? State.currentlyFocusedField() : State.currentlyFocusedInput();
  voice.focused(tagOf(input as TextInputInstance | null));
}

interface VoiceOptions extends Pick<VoiceTarget, 'of' | 'tidy' | 'write'> { max?: number; active?: boolean; unsent?: () => string }

/**
 * Lets a text box be spoken into: give the result to a `VoiceButton` beside the box and a `VoiceStrip` where it cannot
 * scroll away. The words arrive in the box like typed ones, through its own `onChangeText`, which calls `voice.typed()`
 * and when that says no shows its own text again;
 * `max` is its `maxLength`. `field` may also be a function, for a screen with several boxes. `of` is what the box writes
 * for: another one, `active: false`, another screen or a sheet in front, or the box going away ends the dictation at once. With `tidy` the
 * words are tidied once it is over. A box that loses its text with its screen gives `unsent`. After sending, saving,
 * clearing or deleting call `voice.drop()`.
 */
export function useVoice(field: RefObject<TextInputInstance | null> | (() => TextInputInstance | null), { active = true, of, write, ...rest }: VoiceOptions = {}): VoiceTarget {
  const box = useRef({ field, ...rest });
  // The text of the box stays when it turns to another room.
  const [unsent] = useState(() => rest.unsent && { text: () => box.current.unsent?.() ?? '', spoken: false });
  const target = useMemo<VoiceTarget>(() => ({
    of, write, unsent, box,
    field: () => {
      const { field: input } = box.current;
      return tagOf(typeof input === 'function' ? input() : input.current);
    },
    max: () => box.current.max,
    tidy: () => box.current.tidy?.() ?? null,
  }), [of, unsent, write]);
  const now = useRef(target);
  // When the box itself is gone its text is too.
  useLayoutEffect(() => () => voice?.leave(now.current, true), []);
  useLayoutEffect(() => { box.current = { field, ...rest }; });
  // Before the screen shows the next one.
  useLayoutEffect(() => {
    const before = now.current;
    now.current = target;
    if (before !== target) voice?.leave(before);
  }, [target]);
  useFocusEffect(useCallback(() => () => voice?.pause(now.current), []));
  useLayoutEffect(() => { if (!active) voice?.pause(target); }, [active, target]);
  return target;
}

const nothing = () => () => {};
const NONE = null;

/** `select` must give the same value for the same state. */
export function useVoiceState<T>(target: VoiceTarget, select: (state: VoiceState) => T): T | null {
  const read = () => voice ? select(voice.get(target)) : NONE;
  return useSyncExternalStore(voice?.subscribe ?? nothing, read, read);
}

/** Ask before anything is sent, saved or passed on: while words are still coming the last ones would be left behind. */
export function stillListening(): boolean {
  if (!voice?.busy()) return false;
  showToast(voiceCopy.wait, { why: 'blocked' });
  return true;
}

/** The same for what a button looks like. */
export function useVoiceBusy(target: VoiceTarget): boolean {
  return useVoiceState(target, (state) => state.phase !== 'idle') ?? false;
}
