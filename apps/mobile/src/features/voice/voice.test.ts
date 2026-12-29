import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { VoiceEvent, VoiceField } from '../../../modules/voice-input';
import { createVoice, type VoiceTarget } from './voice.ts';

const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function phone(options: { device?: 'ready' | 'downloadable' | 'none'; usual?: boolean; told?: boolean; permission?: 'granted' | 'denied' | 'blocked' } = {}) {
  const boxes = new Map<number, VoiceField>();
  let partial = '';
  let edits: NonNullable<VoiceField['edits']> = [];
  let listener: (event: VoiceEvent) => void = () => {};
  const timers = new Set<{ at: number; run: () => void }>();
  let time = 0;
  const p = {
    boxes, calls: [] as string[], lost: [] as string[], unsent: [] as string[], held: 0, awake: 0, front: true, device: options.device ?? 'ready' as 'ready' | 'downloadable' | 'none',
    /** Runs between a look at the box and the change of it. */
    before: () => {}, slow: null as Promise<void> | null, told: options.told ?? false, permission: options.permission ?? 'granted', id: 0, live: false, max: undefined as number | undefined,
    box: (text = '', at = text.length, focused = true) => {
      boxes.set(1, { text, start: at, end: at, focused, composing: false });
      return boxes.get(1)!;
    },
    /** What the keyboard does, one change at a time: [start, removed, inserted]. */
    type: (...changes: [number, string, string][]) => {
      const box = boxes.get(1)!;
      for (const [start, removed, inserted] of changes) {
        box.text = box.text.slice(0, start) + inserted + box.text.slice(start + removed.length);
        box.start = box.end = start + inserted.length;
        edits.push({ start, removed, inserted });
      }
    },
    say: async (type: VoiceEvent['type'], text = '') => {
      if (type === 'end') p.live = false;
      partial = type === 'partial' ? text : '';
      listener({ id: p.id, type, text });
      await settle();
    },
    pass: async (ms: number) => {
      time += ms;
      for (const timer of [...timers]) if (timer.at <= time && timers.delete(timer)) timer.run();
      await settle();
    },
    voice: null as unknown as ReturnType<typeof createVoice>,
  };
  p.voice = createVoice({
    native: {
      check: async () => { await p.slow; return { device: p.device, phone: options.usual ?? true }; },
      start: async (id, onDevice) => { if (!p.front) return false; p.calls.push(onDevice ? 'start in phone' : 'start usual'); p.id = id; p.live = true; return true; },
      stop: async () => { p.calls.push('stop'); },
      finish: async () => { p.calls.push('finish'); if (p.live) { p.live = false; if (partial) listener({ id: p.id, type: 'final', text: partial }); partial = ''; listener({ id: p.id, type: 'end', text: 'stopped' }); } },
      download: async () => { p.calls.push('download'); return true; },
      readField: async (tag, end) => {
        const box = boxes.get(tag);
        if (!box) throw new Error('gone');
        if (end) box.composing = false;
        const seen = edits;
        edits = [];
        return { ...box, ...(seen.length ? { edits: seen } : {}) };
      },
      leaveField: async () => { edits = []; },
      replaceInField: async (tag, { expected, start, end, insert, follow, atSelection, force }) => {
        const box = boxes.get(tag);
        p.before();
        if (!box || box.text !== expected || (box.composing && !force) || (atSelection && (box.start !== start || box.end !== end))) return false;
        // Android's length filter.
        assert.ok(box.text.length - (end - start) + insert.length <= (p.max ?? Infinity));
        box.text = box.text.slice(0, start) + insert + box.text.slice(end);
        if (follow) box.start = box.end = start + insert.length;
        p.voice?.typed();
        box.composing = false;
        return true;
      },
      addListener: (_, next) => { listener = next; return { remove() {} }; },
    },
    permission: async () => p.permission,
    front: async () => p.front,
    told: async () => p.told,
    setTold: () => { p.told = true; },
    hold: () => { p.held++; return () => { p.held--; }; },
    awake: () => { p.awake++; return () => { p.awake--; }; },
    lost: (words, unsent) => { (unsent ? p.unsent : p.lost).push(words); },
    after: (ms, run) => { const timer = { at: time + ms, run }; timers.add(timer); return () => { timers.delete(timer); }; },
  });
  return p;
}
const target = (tag = 1, max?: number): VoiceTarget => ({ field: () => tag, max: () => max });

test('inside the phone: starts without a question, shows the words live, puts them in at the end of each part', async () => {
  const p = phone(), box = p.box('내일'), t = target();
  await p.voice.toggle(t);
  assert.deepEqual(p.calls, ['start in phone']);
  assert.equal(p.voice.get(t).phase, 'starting');
  await p.say('ready');
  assert.equal(p.voice.get(t).phase, 'listening');
  await p.say('partial', '치과');
  assert.deepEqual([p.voice.get(t).shown, box.text], ['치과', '내일']);
  await p.say('final', '치과 예약');
  assert.deepEqual([p.voice.get(t).shown, box.text], ['', '내일 치과 예약']);
  await p.voice.toggle(t);
  assert.equal(p.voice.get(t).phase, 'finishing');
  await p.say('final', '세 시');
  await p.say('end', 'stopped');
  assert.equal(box.text, '내일 치과 예약 세 시');
  assert.deepEqual([p.voice.get(t).phase, p.voice.get(t).canUndo, p.held], ['idle', true, 0]);
  box.text += ' 꼭';
  await p.voice.undo();
  assert.equal(box.text, '내일 꼭');
});

test('the usual recogniser is told of once, before the first recording', async () => {
  const p = phone({ device: 'none' }), t = target();
  p.box();
  await p.voice.toggle(t);
  assert.equal(p.voice.get(t).phase, 'asking');
  assert.deepEqual(p.calls, []);
  p.voice.decline();
  assert.equal(p.voice.get(t).phase, 'idle');
  await p.voice.toggle(t);
  p.voice.accept();
  await settle();
  assert.deepEqual(p.calls, ['start usual']);
  await p.say('end', 'stopped');
  assert.equal(p.voice.get(t).note, 'nothing');
  await p.voice.toggle(t);
  assert.deepEqual(p.calls, ['start usual', 'start usual']);
});

test('without a network the usual recogniser may lack Korean that can be downloaded', async () => {
  const p = phone({ device: 'downloadable', told: true }), t = target();
  p.box();
  await p.voice.toggle(t);
  await p.say('end', 'language');
  assert.equal(p.voice.get(t).note, 'noKoreanYet');
});

test('Korean is downloaded only by the button that says so', async () => {
  const p = phone({ device: 'downloadable' }), t = target();
  p.box();
  await p.voice.toggle(t);
  assert.equal(p.voice.get(t).canDownload, true);
  assert.deepEqual(p.calls, []);
  await p.voice.download();
  assert.deepEqual([p.calls, p.voice.get(t).note], [['download'], 'downloading']);
});

test('a refused microphone, no recogniser, and Korean still to download', async () => {
  for (const [options, note] of [
    [{ permission: 'denied' }, 'denied'], [{ permission: 'blocked' }, 'blocked'],
    [{ device: 'none', usual: false }, 'none'], [{ device: 'downloadable', usual: false }, 'noKoreanYet'],
  ] as const) {
    const p = phone(options), t = target();
    p.box();
    await p.voice.toggle(t);
    assert.deepEqual([p.voice.get(t).phase, p.voice.get(t).note, p.calls, p.held], ['idle', note, [], 0]);
    await p.pass(20_000);
    assert.equal(p.voice.get(t).note, null);
  }
});

test('a recogniser in the phone without Korean gives way to the usual one, which asks first', async () => {
  const p = phone(), t = target();
  p.box();
  await p.voice.toggle(t);
  await p.say('end', 'language');
  assert.equal(p.voice.get(t).phase, 'asking');
  p.voice.accept();
  await settle();
  assert.deepEqual(p.calls, ['start in phone', 'start usual']);
  await p.say('end', 'language');
  assert.equal(p.voice.get(t).note, 'noKorean');
});

test('while the owner types, the words wait for a pause and nothing is lost or doubled', async () => {
  const p = phone(), box = p.box(), t = target();
  await p.voice.toggle(t);
  Object.assign(box, { text: '하', start: 1, end: 1, composing: true });
  await p.say('final', '말한 글');
  assert.equal(box.text, '하');
  Object.assign(box, { text: '한', composing: true });
  await p.pass(700);
  assert.deepEqual([box.text, p.voice.get(t).shown], ['한', '말한 글']);
  box.composing = false;
  await p.pass(700);
  assert.deepEqual([box.text, p.voice.get(t).shown], ['한 말한 글', '']);
  await p.say('end', 'stopped');
  await p.voice.undo();
  assert.equal(box.text, '한');
});

test('leaving the app puts the words in at once, also in the middle of a typing pause', async () => {
  const p = phone(), box = p.box(), t = target();
  await p.voice.toggle(t);
  Object.assign(box, { text: '하', start: 1, end: 1, composing: true });
  await p.say('final', '첫 마디');
  await p.say('final', '둘째');
  await p.say('end', 'background');
  assert.equal(box.text, '하 첫 마디 둘째');
  assert.deepEqual([p.voice.get(t).phase, p.voice.get(t).note, p.held], ['idle', null, 0]);
});

test('a box without the cursor gets the words at its end', async () => {
  const p = phone(), box = p.box('가 나', 0, false), t = target();
  await p.voice.toggle(t);
  await p.say('final', '다');
  assert.equal(box.text, '가 나 다');
});

test('a full box keeps the rest for copying', async () => {
  const p = phone(), box = p.box('내일'), t = target(1, 5);
  await p.voice.toggle(t);
  await p.say('final', '치과 예약');
  assert.equal(box.text, '내일 치과');
  assert.deepEqual([p.voice.get(t).note, p.voice.get(t).rest, p.voice.get(t).phase, p.held], ['full', '예약', 'idle', 0]);
});

test('a box that is gone gives its words back', async () => {
  const p = phone(), t = target();
  p.box();
  await p.voice.toggle(t);
  await p.say('partial', '아직 말하는');
  p.voice.leave(t);
  await settle();
  assert.deepEqual([p.lost, p.held, p.calls.at(-1)], [['아직 말하는'], 0, 'finish']);
  const q = phone();
  q.box();
  await q.voice.toggle(t);
  q.boxes.clear();
  await q.say('final', '갈 곳 없는');
  assert.deepEqual([q.lost, q.held, q.voice.get(t).phase], [['갈 곳 없는'], 0, 'idle']);
});

test('another box takes over after the first got its words', async () => {
  const p = phone(), box = p.box(), first = target(), second = target(2);
  p.boxes.set(2, { text: '', start: 0, end: 0, focused: true, composing: false });
  await p.voice.toggle(first);
  await p.say('final', '하나');
  await p.voice.toggle(second);
  await settle();
  await p.say('final', '둘');
  assert.deepEqual([box.text, p.boxes.get(2)!.text, p.voice.get(first).phase], ['하나', '둘', 'idle']);
  assert.equal(p.held, 1);
});

test('nothing is left to undo once the text was sent', async () => {
  const p = phone(), t = target();
  p.box();
  await p.voice.toggle(t);
  await p.say('final', '네');
  p.voice.done(t);
  assert.equal(p.voice.get(t).phase, 'starting');
  await p.say('end', 'stopped');
  p.voice.done(t);
  assert.equal(p.voice.get(t).canUndo, false);
});

test('a second tap before it listens calls it off', async () => {
  const p = phone(), t = target();
  p.box();
  const first = p.voice.toggle(t);
  await p.voice.toggle(t);
  await first;
  assert.deepEqual([p.calls, p.voice.get(t).phase, p.held], [[], 'idle', 0]);
});

test('why it ended is said', async () => {
  for (const [why, heard, note] of [
    ['quiet', true, 'quiet'], ['quiet', false, 'nothing'], ['call', true, 'call'], ['network', true, 'network'], ['busy', false, 'busy'], ['odd', true, 'other'],
  ] as const) {
    const p = phone(), t = target();
    p.box();
    await p.voice.toggle(t);
    if (heard) await p.say('final', '네');
    await p.say('end', why);
    assert.equal(p.voice.get(t).note, note);
  }
});

test('an open syllable is never cut: the words wait for it, or for a tap', async () => {
  const p = phone(), box = p.box(), t = target();
  await p.voice.toggle(t);
  p.type([0, '', '하']);
  box.composing = true;
  await p.say('final', '말한 글');
  for (let i = 0; i < 10; i++) await p.pass(700);
  assert.deepEqual([box.text, box.composing, p.voice.get(t).holding, p.voice.get(t).shown], ['하', true, true, '말한 글']);
  p.type([0, '하', '한']);
  await p.pass(700);
  assert.deepEqual([box.text, box.composing], ['한', true]);
  p.voice.insertNow();
  await settle();
  assert.deepEqual([box.text, p.voice.get(t).holding], ['한 말한 글', false]);
  await p.say('end', 'quiet');
  // Words that wait after the end keep neither the screen on nor the tap from working.
  const q = phone(), other = q.box();
  await q.voice.toggle(t);
  Object.assign(other, { text: '하', start: 1, end: 1, composing: true });
  await q.say('final', '말');
  await q.say('end', 'quiet');
  await q.pass(1400);
  assert.deepEqual([other.text, q.awake, q.held, q.voice.get(t).holding], ['하', 0, 1, true]);
  q.voice.insertNow();
  await settle();
  assert.deepEqual([other.text, q.held, q.voice.get(t).phase], ['하 말', 0, 'idle']);
});

test('the taps that start and stop it end a syllable, for nobody types then', async () => {
  const p = phone(), box = p.box('하'), t = target();
  box.composing = true;
  await p.voice.toggle(t);
  assert.equal(box.composing, false);
  p.type([1, '', '고']);
  box.composing = true;
  await p.voice.toggle(t);
  await settle();
  await p.say('final', '말');
  await p.say('end', 'stopped');
  await p.pass(700);
  assert.equal(box.text, '하고 말');
});

test('a selection that was let go at the last moment is not replaced', async () => {
  const p = phone(), box = p.box('내일 병원'), t = target();
  Object.assign(box, { start: 3, end: 5 });
  await p.voice.toggle(t);
  p.before = () => {
    p.before = () => {};
    box.start = 5;
  };
  await p.say('final', '치과');
  assert.equal(box.text, '내일 병원 치과');
});

test('undo gives back what was selected, whatever is typed around it', async () => {
  const p = phone(), box = p.box('원본'), t = target();
  Object.assign(box, { start: 0, end: 2 });
  await p.voice.toggle(t);
  await p.say('final', '비');
  await p.say('end', 'stopped');
  p.type([0, '', 'ㅂ'], [0, 'ㅂ', '비'], [1, '', '밀'], [2, '', ' ']);
  assert.equal(box.text, '비밀 비');
  await p.voice.undo();
  assert.equal(box.text, '비밀 원본');
});

test('when it cannot be known which letters were typed undo changes nothing, and the old words can be copied', async () => {
  const p = phone(), box = p.box('원본'), t = target();
  Object.assign(box, { start: 0, end: 2 });
  await p.voice.toggle(t);
  await p.say('final', '비');
  await p.say('end', 'stopped');
  box.text = '비밀 비';
  await p.voice.undo();
  assert.deepEqual([box.text, p.voice.get(t).note, p.voice.get(t).rest, p.voice.get(t).canUndo], ['비밀 비', 'noUndo', '원본', false]);
});

test('speaking over words just spoken: undo goes back to before the first', async () => {
  const p = phone(), box = p.box('원본'), t = target();
  Object.assign(box, { start: 0, end: 2 });
  await p.voice.toggle(t);
  await p.say('final', '치과');
  Object.assign(box, { start: 0, end: 2 });
  await p.say('final', '병원');
  await p.say('end', 'stopped');
  assert.equal(box.text, '병원');
  await p.voice.undo();
  assert.equal(box.text, '원본');
});

test('undo that would not fit any more leaves the box alone', async () => {
  const p = phone(), box = p.box('가나 원본'), t = target(1, 5);
  p.max = 5;
  Object.assign(box, { start: 3, end: 5 });
  await p.voice.toggle(t);
  await p.say('final', '나');
  await p.say('end', 'stopped');
  p.type([4, '', '!']);
  await p.voice.undo();
  assert.deepEqual([box.text, p.voice.get(t).note, p.voice.get(t).rest], ['가나 나!', 'noUndo', '원본']);
});

test('a full box can still be undone', async () => {
  const p = phone(), box = p.box('내일 원본'), t = target(1, 6);
  p.max = 6;
  Object.assign(box, { start: 3, end: 5 });
  await p.voice.toggle(t);
  await p.say('final', '치과 예약');
  assert.deepEqual([box.text, p.voice.get(t).rest, p.voice.get(t).canUndo], ['내일 치과', '예약', true]);
  await p.voice.undo();
  assert.equal(box.text, '내일 원본');
});

test('leaving the app while words wait after the end puts them in at once and asks no AI', async () => {
  const d = await dictated();
  await d.p.voice.toggle(d.t);
  Object.assign(d.box, { text: '하', start: 1, end: 1 });
  await d.p.say('final', RAW);
  await d.p.say('end', 'stopped');
  assert.equal(d.box.text, '하');
  d.p.voice.away();
  await settle();
  assert.deepEqual([d.box.text, d.p.voice.get(d.t).phase, d.p.held], ['하 ' + RAW, 'idle', 0]);
  await d.p.pass(700);
  assert.equal(d.asked.length, 0);
});

test('nothing starts once the app was left', async () => {
  let go = () => {};
  const p = phone({ told: true }), t = target();
  p.box();
  p.slow = new Promise((done) => { go = done; });
  const tap = p.voice.toggle(t);
  await settle();
  p.voice.away();
  go();
  await tap;
  assert.deepEqual([p.calls, p.voice.get(t).phase, p.held], [[], 'idle', 0]);
  // The phone says no as well, should the app not know yet.
  const q = phone();
  q.box();
  q.front = false;
  await q.voice.toggle(t);
  assert.deepEqual([q.calls, q.voice.get(t).phase, q.held], [[], 'idle', 0]);
});

test("Android's question in front of the app does not call it off", async () => {
  const p = phone(), t = target();
  p.box();
  const tap = p.voice.toggle(t);
  // The question covers the app.
  await Promise.resolve();
  await Promise.resolve();
  p.voice.away();
  await tap;
  assert.deepEqual(p.calls, ['start in phone']);
});

test('one failure inside the phone does not send the next dictation away', async () => {
  const p = phone({ told: true }), t = target();
  p.box();
  await p.voice.toggle(t);
  await p.say('end', 'other');
  await p.say('final', '네');
  await p.say('end', 'stopped');
  await p.voice.toggle(t);
  assert.deepEqual(p.calls, ['start in phone', 'start usual', 'start in phone']);
});

test('what a deleted box was still to get is dropped', async () => {
  const p = phone(), box = p.box('지울 글'), t = target();
  await p.voice.toggle(t);
  await p.say('partial', '아직');
  p.voice.drop(t, 2);
  assert.equal(p.voice.get(t).phase, 'starting');
  p.voice.drop(t, 1);
  box.text = '';
  await p.say('final', '아직 말하는');
  await p.say('end', 'stopped');
  await p.pass(700);
  assert.deepEqual([box.text, p.lost, p.held, p.awake, p.voice.get(t).phase], ['', [], 0, 0, 'idle']);
  const d = await dictated();
  await d.speak(RAW);
  d.p.voice.drop(d.t, 1);
  d.box.text = '';
  await d.asked[0].answer(TIDY);
  await d.p.pass(2000);
  assert.deepEqual([d.box.text, d.asked[0].signal.aborted], ['', true]);
});

test('before the box is used for something else everything said is in it', async () => {
  const p = phone(), box = p.box('가'), t = target();
  await p.voice.toggle(t);
  await p.say('final', '첫');
  await p.say('partial', '둘');
  box.composing = true;
  assert.equal(await p.voice.settle(t), '가 첫 둘');
  assert.deepEqual([box.text, p.voice.get(t).phase], ['가 첫 둘', 'idle']);
  assert.equal(await p.voice.settle(t), null);
});

test('leaving a box that keeps nothing gives back all that was said and not sent', async () => {
  const p = phone(), box = p.box('부탁'), t: VoiceTarget = { field: () => 1, unsent: () => box.text };
  await p.voice.toggle(t);
  await p.say('final', '첫 마디');
  await p.say('end', 'stopped');
  await p.pass(30_000);
  await p.voice.toggle(t);
  await p.say('final', '둘째 마디');
  await p.say('partial', '셋째');
  p.voice.leave(t);
  assert.deepEqual([p.unsent, p.lost], [['부탁 첫 마디 둘째 마디 셋째'], []]);
  p.voice.leave(t);
  assert.equal(p.unsent.length, 1);
  // Sent, or deleted by hand: nothing to give back.
  await p.voice.toggle(t);
  await p.say('final', '네');
  await p.say('end', 'stopped');
  p.voice.done(t);
  p.voice.leave(t);
  await p.voice.toggle(t);
  await p.say('final', '네');
  await p.say('end', 'stopped');
  box.text = '';
  p.voice.leave(t);
  assert.deepEqual([p.unsent.length, p.lost], [1, []]);
});

test('a box may write spoken words its own way', async () => {
  const p = phone(), box = p.box('내일'), t: VoiceTarget = { field: () => 1, write: (words) => words.replace('세 시', '3시') };
  await p.voice.toggle(t);
  await p.say('final', '세 시에 치과');
  await p.say('final', '세 시에 약');
  assert.equal(box.text, '내일 3시에 치과 3시에 약');
});

const RAW = '음 지금 세 시고 어 카페에 앉아 있어', TIDY = '지금 세 시고, 카페에 앉아 있어.', RAW_CHANGED = RAW.replace('카페', '집');
/** One dictation in a box that is tidied; `answer` ends the wait for the AI. */
async function dictated(before = '', max?: number) {
  const p = phone(), box = p.box(before);
  const asked: { spoken: string; signal: AbortSignal; answer: (text: string) => Promise<void>; fail: () => Promise<void> }[] = [];
  const t: VoiceTarget = { field: () => 1, max: () => max, tidy: async () => (spoken, signal) => new Promise((done, fail) => {
    asked.push({ spoken, signal, answer: async (text) => { done(text); await settle(); }, fail: async () => { fail(Error('x')); await settle(); } });
  }) };
  const speak = async (words: string, end = 'stopped') => {
    await p.voice.toggle(t);
    await p.say('final', words);
    await p.say('end', end);
  };
  const type = async (text: string) => { box.text = text; await p.voice.typed(); await settle(); };
  return { p, box, t, asked, speak, type, tidy: () => p.voice.get(t).tidy };
}

test('only the spoken part is tidied, in its place, and one tap goes back and forth', async () => {
  const d = await dictated('점심.');
  await d.speak(RAW);
  assert.deepEqual([d.box.text, d.tidy(), d.asked.map((ask) => ask.spoken)], ['점심. ' + RAW, 'asking', [RAW]]);
  await d.asked[0].answer(TIDY);
  assert.equal(d.box.text, '점심. ' + RAW);
  await d.p.pass(700);
  assert.deepEqual([d.box.text, d.tidy()], ['점심. ' + TIDY, 'tidy']);
  await d.p.voice.other();
  assert.deepEqual([d.box.text, d.tidy()], ['점심. ' + RAW, 'raw']);
  await d.p.pass(600_000);
  await d.p.voice.other();
  assert.deepEqual([d.box.text, d.tidy()], ['점심. ' + TIDY, 'tidy']);
  await d.type('아침. ' + d.box.text);
  await d.type(d.box.text + ' 끝');
  await d.p.voice.undo();
  assert.equal(d.box.text, '아침. 점심. 끝');
});

test('typing beside the spoken part goes on, typing in it leaves it alone', async () => {
  const beside = await dictated();
  await beside.speak(RAW);
  await beside.type(RAW + ' 그리고');
  await beside.asked[0].answer(TIDY);
  await beside.type(RAW + ' 그리고 비');
  await beside.p.pass(700);
  assert.equal(beside.box.text, RAW + ' 그리고 비');
  await beside.p.pass(700);
  assert.equal(beside.box.text, TIDY + ' 그리고 비');
  await beside.type(TIDY.replace('카페', '집') + ' 그리고 비');
  assert.equal(beside.tidy(), null);

  const inside = await dictated();
  await inside.speak(RAW);
  const mine = RAW.replace('카페', '집');
  await inside.type(mine);
  assert.deepEqual([inside.tidy(), inside.asked[0].signal.aborted], [null, true]);
  await inside.asked[0].answer(TIDY);
  await inside.p.pass(2000);
  assert.equal(inside.box.text, mine);
});

test('spoken words deleted or changed before the end are not sent', async () => {
  for (const text of ['', '점심.', '점심. ' + RAW_CHANGED]) {
    const d = await dictated('점심.');
    await d.p.voice.toggle(d.t);
    await d.p.say('final', RAW);
    d.box.text = text;
    await d.p.voice.typed();
    await d.p.voice.toggle(d.t);
    await d.p.say('end', 'stopped');
    assert.deepEqual([d.asked.length, d.box.text], [0, text]);
  }
});

test('an open syllable is not cut for the tidy words either: they are offered', async () => {
  const d = await dictated();
  await d.speak(RAW);
  await d.type(RAW + ' 하');
  d.box.composing = true;
  await d.asked[0].answer(TIDY);
  for (let i = 0; i < 12; i++) await d.p.pass(700);
  assert.deepEqual([d.box.text, d.box.composing, d.tidy()], [RAW + ' 하', true, 'raw']);
  await d.p.voice.other();
  assert.deepEqual([d.box.text, d.tidy()], [TIDY + ' 하', 'tidy']);
});

test('the words really said do not fit any more: they can be copied', async () => {
  const d = await dictated('', RAW.length);
  await d.speak(RAW);
  await d.asked[0].answer('지금 세 시고 카페에 앉아 있어');
  await d.p.pass(700);
  await d.type(d.box.text + ' 비온다');
  await d.p.voice.other();
  assert.deepEqual([d.p.voice.get(d.t).note, d.p.voice.get(d.t).rest], ['noUndo', RAW]);
});

test('changed by the owner while the answer waits for a pause', async () => {
  const d = await dictated();
  await d.speak(RAW);
  await d.asked[0].answer(TIDY);
  d.box.text = RAW.replace('세 시', '네 시');
  await d.p.pass(700);
  await d.p.pass(700);
  assert.deepEqual([d.box.text, d.tidy()], [RAW.replace('세 시', '네 시'), null]);
});

test('an error, an odd answer, no answer and a full box leave the words as they were said', async () => {
  for (const end of ['fail', 'odd', 'late'] as const) {
    const d = await dictated();
    await d.speak(RAW);
    if (end === 'fail') await d.asked[0].fail();
    else if (end === 'odd') await d.asked[0].answer('오늘 하루도 고생 많으셨어요. 푹 쉬세요.');
    else await d.p.pass(90_000);
    assert.deepEqual([d.box.text, d.tidy(), d.p.voice.get(d.t).canUndo], [RAW, 'failed', true], end);
  }
  const full = await dictated('', RAW.length);
  await full.speak(RAW);
  await full.asked[0].answer(RAW);
  assert.deepEqual([full.box.text, full.tidy()], [RAW, null]);
});

test('nothing is asked for a few words, a call, words that did not fit, or with the switch off', async () => {
  const short = await dictated();
  await short.speak('음 졸려');
  assert.equal(short.asked.length, 0);
  const call = await dictated();
  await call.speak(RAW, 'call');
  assert.equal(call.asked.length, 0);
  const full = await dictated('', 12);
  await full.speak(RAW);
  assert.equal(full.asked.length, 0);
  const p = phone(), off: VoiceTarget = { field: () => 1, tidy: async () => null };
  p.box();
  await p.voice.toggle(off);
  await p.say('final', RAW);
  await p.say('end', 'stopped');
  assert.deepEqual([p.voice.get(off).tidy, p.voice.get(off).canUndo], [null, true]);
});

test('leaving the screen, the app or the box cancels the request', async () => {
  for (const go of ['stopFor', 'away', 'leave', 'toggle'] as const) {
    const d = await dictated();
    await d.speak(RAW);
    if (go === 'away') d.p.voice.away();
    else await d.p.voice[go](d.t);
    assert.equal(d.asked[0].signal.aborted, true, go);
    await d.asked[0].answer(TIDY);
    await d.p.pass(700);
    assert.equal(d.box.text, RAW, go);
  }
  const d = await dictated();
  await d.p.voice.toggle(d.t);
  d.p.voice.stopFor(d.t);
  await d.p.say('final', RAW);
  await d.p.say('end', 'stopped');
  assert.deepEqual([d.box.text, d.asked.length], [RAW, 0]);
});
