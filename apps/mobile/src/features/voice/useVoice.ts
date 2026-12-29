import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { type RefObject, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState, findNodeHandle, PermissionsAndroid, Platform, type TextInputInstance } from 'react-native';

import { showCopied } from '@/lib/copiedToast';
import { noteOpen, whileBusy } from '@/lib/inUse';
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
  lost: (words, unsent) => showToast(unsent ? voiceCopy.unsent : voiceCopy.left, { actionLabel: voiceCopy.copy, onAction: () => void copySpoken(words) }),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
});

if (voice) AppState.addEventListener('change', (now) => { if (now === 'background') voice.away(); });

/** The tag of a mounted box. On the web (previews) the element itself stands for it. */
function tagOf(input: TextInputInstance | null): number | null {
  if (!input) return null;
  return Platform.OS === 'web' ? input as unknown as number : findNodeHandle(input) ?? null;
}

interface VoiceOptions extends Pick<VoiceTarget, 'tidy' | 'write' | 'unsent'> { max?: number; active?: boolean; of?: string }

/**
 * Lets a text box be spoken into: give the result to a `VoiceButton` beside the box and a `VoiceStrip` above or below it.
 * The words arrive in the box like typed ones, through its own `onChangeText`; `max` is its `maxLength`. `field` may
 * also be a function, for a screen with several boxes. Listening ends when the component goes away; `active: false` ends it
 * when the screen is left behind or the box closed, and so does another `of`, what the box writes for. With `tidy` the
 * words of a dictation are tidied once it is over; such a box calls `voice.typed()` in its `onChangeText`. A box that
 * loses its text with its screen gives `unsent`, and calls `voice.done()` when that was sent.
 */
export function useVoice(field: RefObject<TextInputInstance | null> | (() => TextInputInstance | null), { active = true, of, ...rest }: VoiceOptions = {}): VoiceTarget {
  const box = useRef({ field, ...rest });
  useEffect(() => { box.current = { field, ...rest }; });
  const keeps = !rest.unsent;
  const target = useMemo<VoiceTarget>(() => ({
    field: () => {
      const { field: input } = box.current;
      return tagOf(typeof input === 'function' ? input() : input.current);
    },
    max: () => box.current.max,
    tidy: async () => await box.current.tidy?.() ?? null,
    write: (spoken) => box.current.write?.(spoken) ?? spoken,
    ...(keeps ? {} : { unsent: () => box.current.unsent?.() ?? '' }),
  }), [keeps]);
  // First, for when the box is gone nothing can go in any more.
  useEffect(() => () => voice?.leave(target), [target]);
  useEffect(() => { if (!active) voice?.stopFor(target); }, [active, target]);
  useEffect(() => () => { void voice?.settle(target); }, [of, target]);
  return target;
}

/** The words said for this box are not wanted any more: what it was for is being deleted. */
export function dropSpeech(target: VoiceTarget, input: TextInputInstance | null | undefined): void {
  voice?.drop(target, tagOf(input ?? null));
}

const nothing = () => () => {};
const NONE = null;

/** `select` must give the same value for the same state. */
export function useVoiceState<T>(target: VoiceTarget, select: (state: VoiceState) => T): T | null {
  const read = () => voice ? select(voice.get(target)) : NONE;
  return useSyncExternalStore(voice?.subscribe ?? nothing, read, read);
}

/** The same for a key or a call that may be ahead of the screen. */
export const voiceBusy = (target: VoiceTarget): boolean => !!voice && voice.get(target).phase !== 'idle';

/** While the words are still coming a box is not sent or saved by its button: the last ones would be left behind. */
export function useVoiceBusy(target: VoiceTarget): boolean {
  return useVoiceState(target, (state) => state.phase !== 'idle') ?? false;
}
