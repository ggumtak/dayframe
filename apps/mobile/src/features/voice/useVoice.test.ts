import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { act, createElement } from 'react';

import type { VoiceTarget } from './voice.ts';

const { createRoot } = createRequire(import.meta.url)('react-dom/client');

/** The real hook. `screen.cover` is what the router runs as another screen comes in front, `boxes` are the text boxes by tag. */
const mocks = new Map([
  ['@react-native-async-storage/async-storage', 'export default { getItem: async () => "1", setItem: async () => {} };'],
  ['expo-clipboard', 'export {};'],
  ['expo-keep-awake', 'export const activateKeepAwakeAsync = async () => {}, deactivateKeepAwake = async () => {};'],
  ['expo-router', 'export const screen = {}; export const useFocusEffect = focus => { screen.cover = focus(); };'],
  ['react-native', `
    export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) }, Platform = { OS: 'ios' };
    export const PermissionsAndroid = {}, focus = { input: null }, TextInput = { State: { currentlyFocusedInput: () => focus.input } };
    export const findNodeHandle = input => input.tag;`],
  ['@/lib/copiedToast', 'export const showCopied = () => {};'],
  ['@/lib/inUse', 'export const noteOpen = () => () => {}, onCovered = () => {}, whileBusy = run => run();'],
  ['@/lib/toast', 'export const said = []; export const showToast = (text) => said.push(text);'],
  ['./copy', 'export const voiceCopy = { unsent: "unsent", left: "left" };'],
  ['../../../modules/voice-input', `
    export const boxes = new Map(), late = [];
    let heard, id;
    export const say = (type, text = '') => heard({ id, type, text });
    export default {
      check: async () => ({ device: 'ready', phone: true }), start: async next => { id = next; return true; }, stop: async () => {}, finish: async () => {},
      readField: async tag => ({ text: boxes.get(tag), start: boxes.get(tag).length, end: boxes.get(tag).length, focused: true, composing: false }),
      replaceInField: async (tag, { expected, start, end, insert }) => {
        boxes.set(tag, expected.slice(0, start) + insert + expected.slice(end));
        late.push(boxes.get(tag));
        return true;
      },
      addListener: (_, next) => { heard = next; },
    };`],
]);
registerHooks({ resolve(specifier, context, next) {
  const mock = mocks.get(specifier);
  if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
  return next(specifier === './voice' ? './voice.ts' : specifier, context);
} });
const { useVoice, noteTextFocus, voice } = await import('./useVoice.ts');
const { screen } = await import('expo-router' as string), { focus } = await import('react-native' as string), { said } = await import('@/lib/toast' as string);
const { boxes, late, say } = await import('../../../modules/voice-input' as string);
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
const win = { HTMLIFrameElement: class {} };
Object.assign(globalThis, { window: win, IS_REACT_ACT_ENVIRONMENT: true });

/** One box on a screen, spoken into for `of`. */
async function show(of: string) {
  boxes.set(1, '');
  late.length = said.length = 0;
  let target!: VoiceTarget;
  const Box = ({ to }: { to: string }) => { target = useVoice(() => ({ tag: 1 }) as never, { of: to }); return null; };
  const ownerDocument = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
  const root = createRoot({ nodeType: 1, ownerDocument, tagName: 'DIV', addEventListener() {} });
  const turn = (to: string) => act(async () => root.render(createElement(Box, { to })));
  await turn(of);
  await voice!.toggle(target);
  await settle();
  say('ready');
  return { turn, target: () => target, close: () => act(async () => root.unmount()) };
}

test('a screen that is no longer in front ends the dictation, without a word from it', async () => {
  const s = await show('a');
  say('partial', '아직 말하는');
  screen.cover();
  assert.deepEqual([voice!.busy(), said], [false, ['left']]);
  say('final', '아직 말하는 중');
  await settle();
  assert.equal(boxes.get(1), '');
  await s.close();
});

test('a text event of the room before is refused in the next one', async () => {
  const s = await show('a');
  say('final', '첫 마디');
  await settle();
  await s.turn('b');
  assert.deepEqual([voice!.busy(), said, late], [false, ['left'], ['첫 마디']]);
  assert.equal(voice!.typed(s.target(), '첫 마디'), true);
  await s.close();
});

test('the cursor in another text box stops it; in none, or in its own, it goes on', async () => {
  const s = await show('a');
  for (const [input, phase] of [[null, 'listening'], [{ tag: 1 }, 'listening'], [{ tag: 2 }, 'finishing']]) {
    focus.input = input;
    noteTextFocus();
    assert.equal(voice!.get(s.target()).phase, phase);
  }
  say('end', 'stopped');
  await settle();
  await s.close();
});
