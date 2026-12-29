import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { VoiceEvent, VoiceField } from '../../../modules/voice-input';
import { clockInDigits } from '../quick-add/spokenClock.ts';
import { createVoice, VOICE_IDLE, type VoiceTarget } from './voice.ts';

const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function phone(options: { device?: 'ready' | 'downloadable' | 'none'; usual?: boolean; told?: boolean; permission?: 'granted' | 'denied' | 'blocked' } = {}) {
  const boxes = new Map<number, VoiceField>();
  let partial = '';
  let listener: (event: VoiceEvent) => void = () => {};
  const timers = new Set<{ at: number; run: () => void }>();
  let time = 0;
  const p = {
    boxes, calls: [] as string[], lost: [] as string[], unsent: [] as string[], held: 0, awake: 0, front: true, queued: null as string[] | null, device: options.device ?? 'ready' as 'ready' | 'downloadable' | 'none',
    /** Runs between a look at the box and the change of it. */
    before: () => {}, slow: null as Promise<void> | null, told: options.told ?? false, permission: options.permission ?? 'granted', id: 0, live: false, max: undefined as number | undefined,
    box: (text = '', at = text.length, focused = true) => {
      boxes.set(1, { text, start: at, end: at, focused, composing: false });
      return boxes.get(1)!;
    },
    /** The text of the box, whoever changed it, as the screen gets it. False when the screen should not take it. */
    typed: (_: string): boolean => true,
    /** What the owner's hand leaves in the box. */
    type: (text: string) => {
      const box = boxes.get(1)!;
      Object.assign(box, { text, start: text.length, end: text.length });
      return p.typed(text);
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
        return { ...box };
      },
      replaceInField: async (tag, { expected, start, end, insert, follow, focused, from, to, force }) => {
        const box = boxes.get(tag);
        await null;
        p.before();
        if (!box || box.text !== expected || (box.composing && !force) || (from !== null && box.start !== from) || (to !== null && box.end !== to)
          || (focused !== null && box.focused !== focused)) return false;
        // Android's length filter.
        assert.ok(box.text.length - (end - start) + insert.length <= (p.max ?? Infinity));
        const old = box.text;
        box.text = box.text.slice(0, start) + insert + box.text.slice(end);
        if (follow) box.start = box.end = start + insert.length;
        box.composing = false;
        const text = box.text;
        // Android says nothing of a change that changes nothing. The screen hears of the others before or after the promise.
        if (text === old) return true;
        if (p.queued) p.queued.push(text);
        else p.typed(text);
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
/** A box for one thing. The screen reports every text of it. */
function open(p: ReturnType<typeof phone>, rest: Partial<VoiceTarget> = {}): VoiceTarget {
  const t: VoiceTarget = { field: () => 1, ...rest };
  p.typed = (text) => !p.voice.typed(t, text);
  return t;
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
  await p.voice.undo();
  assert.equal(box.text, '내일');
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
  p.type('하');
  box.composing = true;
  await p.say('final', '말한 글');
  for (let i = 0; i < 10; i++) await p.pass(700);
  assert.deepEqual([box.text, box.composing, p.voice.get(t).holding, p.voice.get(t).shown], ['하', true, true, '말한 글']);
  p.type('한');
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
  p.type('하고');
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

test('a box may write spoken words its own way', async () => {
  const p = phone(), box = p.box('내일'), t: VoiceTarget = { field: () => 1, write: (words) => words.replaceAll('세 시', '3시') };
  await p.voice.toggle(t);
  await p.say('final', '세 시에 치과');
  await p.say('final', '세 시에 약');
  assert.equal(box.text, '내일 3시에 치과 3시에 약');
});

const RAW = '음 지금 세 시고 어 카페에 앉아 있어', TIDY = '지금 세 시고, 카페에 앉아 있어.';
/** One dictation in a box that is tidied; `answer` ends the wait for the AI. */
async function dictated(before = '', max?: number) {
  const p = phone(), box = p.box(before);
  const asked: { spoken: string; signal: AbortSignal; answer: (text: string) => Promise<void>; fail: () => Promise<void> }[] = [];
  const d = { on: true };
  const t = open(p, { max: () => max, tidy: () => !d.on ? null : (spoken, signal) => new Promise((done, fail) => {
    asked.push({ spoken, signal, answer: async (text) => { done(text); await settle(); }, fail: async () => { fail(Error('x')); await settle(); } });
  }) });
  const speak = async (words: string, end = 'stopped') => {
    await p.voice.toggle(t);
    await p.say('final', words);
    await p.say('end', end);
  };
  return Object.assign(d, { p, box, t, asked, speak, tidy: () => p.voice.get(t).tidy });
}

test('only the spoken part is tidied, in its place, and one tap goes back and forth', async () => {
  const d = await dictated('점심.');
  await d.speak(RAW);
  assert.deepEqual([d.box.text, d.tidy(), d.asked.map((ask) => ask.spoken)], ['점심. ' + RAW, 'asking', [RAW]]);
  await d.asked[0].answer(TIDY);
  assert.deepEqual([d.box.text, d.tidy()], ['점심. ' + TIDY, 'tidy']);
  await d.p.voice.other();
  assert.deepEqual([d.box.text, d.tidy()], ['점심. ' + RAW, 'raw']);
  await d.p.pass(600_000);
  await d.p.voice.other();
  assert.deepEqual([d.box.text, d.tidy()], ['점심. ' + TIDY, 'tidy']);
  await d.p.voice.undo();
  assert.equal(d.box.text, '점심.');
});

test('typing calls the tidying off, and it is not asked for words changed before the end', async () => {
  const d = await dictated();
  await d.speak(RAW);
  d.p.type(RAW + ' 그리고');
  assert.deepEqual([d.tidy(), d.asked[0].signal.aborted], [null, true]);
  await d.asked[0].answer(TIDY);
  await d.p.pass(2000);
  assert.equal(d.box.text, RAW + ' 그리고');
  const before = await dictated('점심.');
  await before.p.voice.toggle(before.t);
  await before.p.say('final', RAW);
  before.p.type('점심. ' + RAW.replace('카페', '집'));
  await before.p.voice.toggle(before.t);
  await before.p.say('end', 'stopped');
  assert.equal(before.asked.length, 0);
});

test('a syllable that stays open is not cut for the tidy words: they are offered', async () => {
  const d = await dictated();
  await d.speak(RAW);
  d.box.composing = true;
  await d.asked[0].answer(TIDY);
  for (let i = 0; i < 12; i++) await d.p.pass(700);
  assert.deepEqual([d.box.text, d.box.composing, d.tidy()], [RAW, true, 'raw']);
  await d.p.voice.other();
  assert.deepEqual([d.box.text, d.tidy()], [TIDY, 'tidy']);
});

test('the switch counts as the microphone goes off, and once more before the words are sent', async () => {
  // It looked off, for its setting was not read yet, and turns on right after.
  const late = await dictated();
  late.on = false;
  await late.p.voice.toggle(late.t);
  await late.p.say('final', RAW);
  await late.p.voice.toggle(late.t);
  late.on = true;
  await late.p.say('end', 'stopped');
  assert.deepEqual([late.asked.length, late.p.voice.get(late.t).canUndo], [0, true]);
  const off = await dictated();
  await off.p.voice.toggle(off.t);
  await off.p.say('final', RAW);
  await off.p.voice.toggle(off.t);
  off.on = false;
  await off.p.say('end', 'stopped');
  assert.equal(off.asked.length, 0);
});

test('leaving the screen, the app or the box cancels the request', async () => {
  for (const go of ['pause', 'away', 'leave', 'drop', 'toggle'] as const) {
    const d = await dictated();
    await d.speak(RAW);
    if (go === 'away') d.p.voice.away(true);
    else await d.p.voice[go](d.t);
    assert.equal(d.asked[0].signal.aborted, true, go);
    await d.asked[0].answer(TIDY);
    await d.p.pass(700);
    assert.equal(d.box.text, RAW, go);
  }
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
  // Longer than the box takes: the words said stay, and so does undo.
  const full = await dictated('', RAW.length);
  await full.speak(RAW);
  await full.asked[0].answer(RAW.replaceAll(' ', ', '));
  assert.deepEqual([full.box.text, full.tidy(), full.p.voice.get(full.t).canUndo], [RAW, 'failed', true]);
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
  const p = phone(), off: VoiceTarget = { field: () => 1, tidy: () => null };
  p.box();
  await p.voice.toggle(off);
  await p.say('final', RAW);
  await p.say('end', 'stopped');
  assert.deepEqual([p.voice.get(off).tidy, p.voice.get(off).canUndo], [null, true]);
});

test('left, covered or behind another app it is over at once, and what comes later goes nowhere', async () => {
  for (const go of ['leave', 'pause', 'away', 'covered', 'background'] as const) {
    const p = phone(), box = p.box('내일'), t = open(p);
    await p.voice.toggle(t);
    await p.say('final', '치과');
    box.composing = true;
    await p.say('final', '예약');
    await p.say('partial', '아직 말하는');
    if (go === 'away') p.voice.away();
    else if (go === 'covered') p.voice.away(true);
    else if (go === 'background') await p.say('end', 'background');
    else p.voice[go](t);
    await settle();
    box.composing = false;
    await p.say('final', '아직 말하는 중');
    await p.pass(2000);
    assert.deepEqual([box.text, p.held, p.awake, p.voice.busy(), p.voice.get(t).phase], ['내일 치과', 0, 0, false, 'idle'], go);
    assert.deepEqual(p.lost, ['예약 아직 말하는'], go);
    p.voice.leave(t);
    assert.equal(p.lost.length, 1);
  }
});

test('another day, room or draft is another target: nothing follows into it', async () => {
  const p = phone(), box = p.box('어제'), yesterday = open(p, { of: 'a' });
  await p.voice.toggle(yesterday);
  await p.say('partial', '어제 이야기');
  p.voice.leave(yesterday);
  const today = open(p, { of: 'b' });
  p.type('오늘');
  await p.say('final', '어제 이야기');
  await p.say('end', 'stopped');
  assert.deepEqual([box.text, p.lost, p.voice.get(today).phase], ['오늘', ['어제 이야기'], 'idle']);
});

test('a second box that is spoken into ends the first', async () => {
  const p = phone(), box = p.box(), first = target(), second = target(2);
  p.boxes.set(2, { text: '', start: 0, end: 0, focused: true, composing: false });
  await p.voice.toggle(first);
  await p.say('final', '하나');
  await p.say('partial', '남은 말');
  await p.voice.toggle(second);
  await p.say('final', '둘');
  assert.deepEqual([box.text, p.boxes.get(2)!.text, p.lost, p.held], ['하나', '둘', ['남은 말'], 1]);
});

test('a box that is gone gives its words back', async () => {
  const p = phone(), t = target();
  p.box();
  await p.voice.toggle(t);
  p.boxes.clear();
  await p.say('final', '갈 곳 없는');
  assert.deepEqual([p.lost, p.held, p.voice.get(t).phase], [['갈 곳 없는'], 0, 'idle']);
});

test('cleared, deleted or emptied by hand: over at once, and nothing is offered', async () => {
  const p = phone(), box = p.box('지울 글'), t = open(p);
  await p.voice.toggle(t);
  await p.say('final', '첫');
  await p.say('partial', '아직');
  p.voice.drop(t);
  box.text = '';
  await p.say('final', '아직 말하는');
  await p.pass(700);
  p.voice.leave(t);
  assert.deepEqual([box.text, p.lost, p.held, p.awake, p.voice.get(t).phase], ['', [], 0, 0, 'idle']);
  await p.voice.toggle(t);
  await p.say('final', '첫');
  await p.say('partial', '아직');
  p.type('');
  await p.say('final', '아직 말하는');
  assert.deepEqual([box.text, p.lost, p.voice.busy()], ['', [], false]);
});

test('words that reached a cleared box too late are not taken for its text', async () => {
  const p = phone(), t = open(p);
  p.box();
  p.queued = [];
  let land = () => {};
  p.before = () => { p.before = () => {}; land(); };
  await p.voice.toggle(t);
  // Cleared just as the change is on its way.
  land = () => p.voice.drop(t);
  await p.say('final', '첫 마디');
  assert.deepEqual(p.queued, ['첫 마디']);
  assert.equal(p.typed('첫 마디'), false);
  assert.equal(p.typed('첫 마디'), true);
});

test('words on their way as the box is left are offered only if they did not land', async () => {
  for (const [composing, lost] of [[false, []], [true, ['첫 마디']]] as const) {
    const p = phone(), box = p.box(), t = open(p);
    p.queued = [];
    await p.voice.toggle(t);
    p.before = () => {
      p.before = () => {};
      box.composing = composing;
      p.voice.pause(t);
    };
    await p.say('final', '첫 마디');
    assert.deepEqual([box.text, p.lost], [composing ? '' : '첫 마디', lost]);
  }
});

test('words the screen has not heard of yet are refused and offered once its text was replaced', async () => {
  for (const go of ['leave', 'drop'] as const) {
    const p = phone(), box = p.box('적던 글'), t = open(p);
    p.queued = [];
    await p.voice.toggle(t);
    await p.say('final', '첫 마디');
    await p.say('final', '둘째');
    await p.say('partial', '셋째');
    assert.equal(box.text, '적던 글 첫 마디 둘째');
    // The text events of both are still on their way: a shared text joins, or the box is cleared.
    if (go === 'leave') p.voice.leave(t, true);
    else p.voice.drop(t);
    assert.deepEqual(p.queued.map(text => p.typed(text)), [false, false], go);
    assert.deepEqual(p.lost, go === 'leave' ? ['첫 마디 둘째 셋째'] : [], go);
    // Typed by hand afterwards: its text again.
    assert.equal(p.typed('적던 글 첫 마디'), true);
  }
});

test('what the owner types is never refused', async () => {
  // The same word said over itself: no text event comes, and none is waited for.
  for (const go of ['button', 'hand'] as const) {
    const p = phone(), box = p.box('우유'), t = open(p);
    box.start = 0;
    await p.voice.toggle(t);
    await p.say('final', '우유');
    await p.say('end', 'stopped');
    if (go === 'button') p.voice.drop(t);
    else assert.equal(p.type(''), true);
    assert.deepEqual(['ㅇ', '우', '웅', '우유'].map(p.type), [true, true, true, true], go);
  }
  // The refusal ends with the next text of the box, and by itself.
  for (const go of ['typed', 'time'] as const) {
    const p = phone(), t = open(p);
    p.box();
    p.queued = [];
    await p.voice.toggle(t);
    await p.say('final', '우유');
    p.voice.drop(t);
    if (go === 'time') await p.pass(500);
    else assert.equal(p.type('우'), true);
    assert.equal(p.type('우유'), true, go);
  }
});

test('the same once the dictation is over', async () => {
  const p = phone(), t = open(p);
  p.box();
  p.queued = [];
  await p.voice.toggle(t);
  await p.say('final', '첫 마디');
  await p.say('end', 'stopped');
  p.voice.leave(t, true);
  assert.deepEqual([p.typed('첫 마디'), p.lost], [false, ['첫 마디']]);
});

test('a box that turns to another room or week takes no late words along; what it held stays', async () => {
  const p = phone(), shared = {}, box = p.box(), a = open(p, { of: 'a', box: shared });
  await p.voice.toggle(a);
  await p.say('final', '첫 마디');
  p.queued = [];
  await p.say('final', '둘째');
  await p.say('partial', '셋째');
  p.voice.leave(a);
  open(p, { of: 'b', box: shared });
  assert.deepEqual([p.typed(p.queued[0]), p.lost, p.voice.busy()], [false, ['둘째 셋째'], false]);
  await p.say('final', '셋째');
  await p.pass(2000);
  assert.equal(box.text, '첫 마디 둘째');
});

test('words on their way stay in a box that keeps its own text, when the microphone moves to the box of another day', async () => {
  const p = phone();
  let tag = 1;
  const t = open(p, { field: () => tag });
  p.box();
  p.queued = [];
  await p.voice.toggle(t);
  await p.say('final', '첫 마디');
  tag = 2;
  p.voice.leave(t);
  assert.deepEqual([p.typed('첫 마디'), p.lost], [true, []]);
});

test('another text box that gets the cursor ends it as a tap on stop does', async () => {
  const p = phone(), box = p.box(), t = open(p);
  await p.voice.toggle(t);
  await p.say('ready');
  await p.say('partial', '첫 마');
  p.voice.focused(1);
  assert.equal(p.voice.get(t).phase, 'listening');
  box.focused = false;
  p.voice.focused(2);
  assert.deepEqual([p.voice.get(t).phase, p.calls.at(-1)], ['finishing', 'stop']);
  await p.say('final', '첫 마디');
  await p.say('end', 'stopped');
  assert.deepEqual([box.text, p.lost, p.voice.busy(), p.voice.get(t).canUndo], ['첫 마디', [], false, true]);
  p.voice.focused(2);
  assert.equal(p.calls.filter(call => call === 'stop').length, 1);
});

test('a box that loses its text gives back all of it if words in it were spoken', async () => {
  const p = phone(), box = p.box('부탁'), unsent = { text: () => box.text, spoken: false };
  const t = open(p, { unsent });
  await p.voice.toggle(t);
  await p.say('final', '첫 마디');
  await p.say('partial', '둘째');
  // Another app: the box stays, so only what is not in it is offered.
  p.voice.away();
  assert.deepEqual([p.lost, p.unsent], [['둘째'], []]);
  await p.voice.toggle(t);
  await p.say('partial', '셋째');
  p.voice.leave(t, true);
  assert.deepEqual([p.lost.length, p.unsent], [1, ['부탁 첫 마디 셋째']]);
  p.voice.leave(t, true);
  assert.equal(p.unsent.length, 1);
  // Sent: nothing to give back.
  await p.voice.toggle(t);
  await p.say('final', '네');
  await p.say('end', 'stopped');
  p.voice.drop(t);
  assert.equal(p.voice.get(t).canUndo, false);
  p.voice.leave(t, true);
  assert.equal(p.unsent.length, 1);
});

test('sending waits while anything is still to come', async () => {
  const p = phone(), box = p.box(), t = open(p);
  assert.equal(p.voice.busy(), false);
  await p.voice.toggle(t);
  assert.equal(p.voice.busy(), true);
  box.composing = true;
  await p.say('final', '말');
  await p.say('end', 'quiet');
  assert.equal(p.voice.busy(), true);
  box.composing = false;
  await p.pass(700);
  assert.deepEqual([box.text, p.voice.busy()], ['말', false]);
});

test('undo only while the box is as the words left it; after that the old words can be copied', async () => {
  const p = phone(), box = p.box('원본'), t = open(p);
  Object.assign(box, { start: 0, end: 2 });
  await p.voice.toggle(t);
  await p.say('final', '치과');
  await p.say('end', 'stopped');
  assert.equal(p.voice.get(t).canUndo, true);
  p.type('치료');
  assert.deepEqual([p.voice.get(t).canUndo, p.voice.get(t).over], [false, '원본']);
  await p.voice.undo();
  assert.equal(box.text, '치료');
  // The screen has not heard of the change yet: the box itself says no.
  Object.assign(box, { text: '원본', start: 0, end: 2 });
  await p.voice.toggle(t);
  await p.say('final', '치과');
  await p.say('end', 'stopped');
  box.text = '치료';
  await p.voice.undo();
  assert.deepEqual([box.text, p.voice.get(t).canUndo, p.voice.get(t).over], ['치료', false, '원본']);
  // Nothing was replaced: nothing to copy, and the line goes.
  await p.voice.toggle(t);
  await p.say('final', '예약');
  await p.say('end', 'stopped');
  p.type('치료 예약했다');
  assert.equal(p.voice.get(t), VOICE_IDLE);
});

test('undo takes back all parts of one dictation, also those over each other', async () => {
  const p = phone(), box = p.box('원본'), t = open(p);
  Object.assign(box, { start: 0, end: 2 });
  await p.voice.toggle(t);
  await p.say('final', '치과');
  Object.assign(box, { start: 0, end: 2 });
  await p.say('final', '병원');
  await p.say('final', '예약');
  await p.say('end', 'stopped');
  assert.equal(box.text, '병원 예약');
  await p.voice.undo();
  assert.equal(box.text, '원본');
});

test('after saving only the words that did not fit are left to copy', async () => {
  const p = phone(), box = p.box('내일'), t = open(p, { max: () => 5 });
  await p.voice.toggle(t);
  await p.say('final', '치과 예약');
  p.voice.drop(t);
  assert.deepEqual([box.text, p.voice.get(t).note, p.voice.get(t).rest, p.voice.get(t).canUndo], ['내일 치과', 'full', '예약', false]);
});

test('a cursor put somewhere else at the last moment is where the words go', async () => {
  const p = phone(), box = p.box('내일 가기', 0, false), t = open(p);
  await p.voice.toggle(t);
  p.before = () => {
    p.before = () => {};
    Object.assign(box, { focused: true, start: 3, end: 3 });
  };
  await p.say('final', '치과');
  assert.equal(box.text, '내일 치과 가기');
});

test('without a recogniser nothing is asked and no syllable is ended; the second try by itself ends none either', async () => {
  const p = phone({ device: 'none', usual: false }), box = p.box('하'), t = open(p);
  let asked = false;
  Object.defineProperty(p, 'permission', { get: () => { asked = true; return 'granted'; } });
  box.composing = true;
  await p.voice.toggle(t);
  assert.deepEqual([asked, box.composing, p.voice.get(t).note], [false, true, 'none']);
  const q = phone({ told: true }), other = q.box('하'), u = open(q);
  await q.voice.toggle(u);
  other.composing = true;
  await q.say('end', 'language');
  assert.deepEqual([q.calls, other.composing], [['start in phone', 'start usual'], true]);
});

test('a time of the day said in two parts is one time', async () => {
  const p = phone(), box = p.box('내일'), t = open(p, { write: clockInDigits });
  await p.voice.toggle(t);
  await p.say('final', '오후 세 시');
  assert.equal(box.text, '내일 오후 3시');
  await p.say('final', '이십오 분에 회의');
  assert.equal(box.text, '내일 오후 3시 25분에 회의');
  await p.say('end', 'stopped');
  await p.voice.undo();
  assert.equal(box.text, '내일');
  // Typed between them: the parts stay as they are.
  await p.voice.toggle(t);
  await p.say('final', '세 시');
  p.type('내일 3시 약');
  await p.say('final', '이십 분에');
  await p.pass(700);
  assert.equal(box.text, '내일 3시 약 이십 분에');
});

test("Android's question in front of the app does not call it off, nor does the sheet about the voice", async () => {
  const p = phone(), t = target();
  p.box();
  const permission = p.permission;
  Object.defineProperty(p, 'permission', { get: () => { p.voice.away(); return permission; } });
  await p.voice.toggle(t);
  assert.deepEqual(p.calls, ['start in phone']);
  const q = phone({ device: 'none' });
  q.box();
  await q.voice.toggle(t);
  q.voice.away(true);
  assert.equal(q.voice.get(t).phase, 'asking');
  q.voice.away();
  assert.equal(q.voice.get(t).phase, 'idle');
});
