import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { VoiceEvent, VoiceField } from '../../../modules/voice-input';
import { createVoice, type VoiceTarget } from './voice.ts';

const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function phone(options: { device?: 'ready' | 'downloadable' | 'none'; usual?: boolean; told?: boolean; permission?: 'granted' | 'denied' | 'blocked' } = {}) {
  const boxes = new Map<number, VoiceField>();
  let listener: (event: VoiceEvent) => void = () => {};
  const timers = new Set<{ at: number; run: () => void }>();
  let time = 0;
  const p = {
    boxes, calls: [] as string[], lost: [] as string[], held: 0, told: options.told ?? false, permission: options.permission ?? 'granted', id: 0, live: false,
    box: (text = '', at = text.length, focused = true) => {
      boxes.set(1, { text, start: at, end: at, focused, composing: false });
      return boxes.get(1)!;
    },
    say: async (type: VoiceEvent['type'], text = '') => {
      if (type === 'end') p.live = false;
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
      check: async () => ({ device: options.device ?? 'ready', phone: options.usual ?? true }),
      start: async (id, onDevice) => { p.calls.push(onDevice ? 'start in phone' : 'start usual'); p.id = id; p.live = true; return true; },
      stop: async () => { p.calls.push('stop'); },
      finish: async () => { p.calls.push('finish'); if (p.live) { p.live = false; listener({ id: p.id, type: 'end', text: 'stopped' }); } },
      download: async () => { p.calls.push('download'); return true; },
      readField: async (tag) => { const box = boxes.get(tag); if (!box) throw new Error('gone'); return { ...box }; },
      replaceInField: async (tag, expected, start, end, insert, follow) => {
        const box = boxes.get(tag);
        if (!box || box.text !== expected) return false;
        box.text = box.text.slice(0, start) + insert + box.text.slice(end);
        if (follow) box.start = box.end = start + insert.length;
        p.voice?.typed();
        box.composing = false;
        return true;
      },
      addListener: (_, next) => { listener = next; return { remove() {} }; },
    },
    permission: async () => p.permission,
    told: async () => p.told,
    setTold: () => { p.told = true; },
    hold: () => { p.held++; return () => { p.held--; }; },
    lost: (words) => { p.lost.push(words); },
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

const RAW = '음 지금 세 시고 어 카페에 앉아 있어', TIDY = '지금 세 시고, 카페에 앉아 있어.';
/** One dictation in a box that is tidied; `answer` ends the wait for the AI. */
async function dictated(before = '', max?: number) {
  const p = phone(), box = p.box(before);
  const asked: { spoken: string; signal: AbortSignal; answer: (text: string) => Promise<void>; fail: () => Promise<void> }[] = [];
  const t: VoiceTarget = { field: () => 1, max: () => max, tidy: (spoken, signal) => new Promise((done, fail) => {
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
  const p = phone(), off: VoiceTarget = { field: () => 1, tidy: () => null };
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
