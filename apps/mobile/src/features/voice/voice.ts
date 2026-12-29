import type { VoiceEvent, VoiceInput } from '../../../modules/voice-input';
import { type Added, changeBetween, followEdit, joinSpoken, placeSpoken, withoutSpoken } from './text.ts';
import { oneStretch, swapSpoken, tidyFits, worthTidying } from './tidy.ts';

export type VoicePhase = 'idle' | 'asking' | 'starting' | 'listening' | 'finishing';
export type VoiceNote = 'nothing' | 'quiet' | 'call' | 'network' | 'busy' | 'microphone' | 'other' | 'none' | 'noKorean' | 'noKoreanYet'
  | 'downloading' | 'denied' | 'blocked' | 'full';

/** A text box that can be spoken into. */
export interface VoiceTarget {
  /** Its React tag, null while it is not on screen. */
  field: () => number | null;
  max?: () => number | undefined;
  /** Takes the filler out of what was said. Null while it is not wanted. */
  tidy?: (spoken: string, signal: AbortSignal) => Promise<string> | null;
}

/** Being tidied, which words are in the box now, or left as they were because it did not work. */
export type VoiceTidy = 'asking' | 'tidy' | 'raw' | 'failed';

export interface VoiceState {
  phase: VoicePhase;
  /** Words heard that are not in the box yet. */
  shown: string;
  note: VoiceNote | null;
  /** Words that did not fit. */
  rest: string;
  canUndo: boolean;
  /** While `asking`: Korean can be downloaded, and then the voice stays in the phone. */
  canDownload: boolean;
  tidy: VoiceTidy | null;
}

export interface VoiceWorld {
  native: VoiceInput;
  /** Android's own question for the microphone. */
  permission: () => Promise<'granted' | 'denied' | 'blocked'>;
  /** The owner has read that the voice may leave the phone. */
  told: () => Promise<boolean>;
  setTold: () => void;
  /** Keeps the screen on, and an update from restarting the app. Call the result when it is over. */
  hold: () => () => void;
  /** The box was gone before these words could go in. */
  lost: (words: string) => void;
  after: (ms: number, run: () => void) => () => void;
}

const LANGUAGE = 'ko-KR';
/** Nobody types for this long: words may go in without breaking a syllable. */
const TYPING_MS = 700;
const NOTE_MS = 20_000;
const REST_MS = 60_000;
const TIDY_MS = 90_000;
export const VOICE_IDLE: VoiceState = { phase: 'idle', shown: '', note: null, rest: '', canUndo: false, canDownload: false, tidy: null };

interface Run {
  id: number;
  target: VoiceTarget;
  tag: number;
  phase: VoicePhase;
  onDevice: boolean;
  sent: boolean;
  canDownload: boolean;
  partial: string;
  waiting: string;
  heard: boolean;
  rest: string;
  added: Added[];
  /** The box as it was last seen. */
  known: string;
  atCursor: boolean;
  /** Its screen was left behind. */
  left: boolean;
  end: string | null;
  placing: boolean;
  /** Ends a wait for a typing pause. */
  wake: () => void;
  release: () => void;
  settled: Promise<void>;
  settle: () => void;
}

/** The words of the last dictation, as long as they can be taken back. */
interface Put {
  tag: number;
  target: VoiceTarget;
  added: Added[];
  known: string;
  words?: { raw: string; tidy: string };
}

/**
 * One dictation at a time for the whole app. Words go into the box through the native field, as the keyboard's do, so a
 * box needs no code of its own for them. Nothing is sent, saved or kept here.
 */
export function createVoice(world: VoiceWorld) {
  const { native } = world;
  let run: Run | null = null;
  let owner: VoiceTarget | null = null;
  let state = VOICE_IDLE;
  let last: Put | null = null;
  let request: AbortController | null = null;
  let swapping = false;
  let deviceFailed = false;
  let ids = 0;
  let clearNote = () => {};
  const listeners = new Set<() => void>();

  native.addListener('voice', onEvent);

  function show(target: VoiceTarget | null, next: Partial<VoiceState>) {
    owner = target;
    state = { ...VOICE_IDLE, ...next };
    listeners.forEach((listener) => listener());
  }
  function draw(r: Run) {
    if (run === r) show(r.target, { phase: r.phase, shown: joinSpoken(r.waiting, r.partial), canDownload: r.canDownload });
  }
  function forget() {
    clearNote();
    last = null;
    request?.abort();
    request = null;
  }
  /** The words are in the box. For a while they can be taken out again. */
  function placed(target: VoiceTarget, next: Partial<VoiceState>) {
    show(target, { ...next, canUndo: !!last });
    clearNote();
    clearNote = world.after(next.rest ? REST_MS : NOTE_MS, () => {
      last = null;
      show(null, {});
    });
  }

  async function begin(target: VoiceTarget) {
    forget();
    const tag = target.field();
    if (tag === null) return;
    let settle = () => {};
    const settled = new Promise<void>((done) => { settle = done; });
    const r: Run = {
      id: ++ids, target, tag, phase: 'starting', onDevice: false, sent: false, canDownload: false, partial: '', waiting: '', heard: false, rest: '',
      added: [], known: '', atCursor: false, left: false, end: null, placing: false, wake: () => {}, release: () => {}, settled, settle,
    };
    run = r;
    draw(r);
    try {
      // Before any question on screen takes the focus away from the box.
      const field = await native.readField(tag);
      if (run !== r) return;
      r.known = field.text;
      r.atCursor = field.focused;
      const allowed = await world.permission();
      if (run !== r) return;
      if (allowed !== 'granted') return close(r, allowed);
      const can = await native.check(LANGUAGE);
      if (run !== r) return;
      r.onDevice = can.device === 'ready' && !deviceFailed;
      r.canDownload = can.device === 'downloadable';
      if (!r.onDevice && !can.phone) return close(r, r.canDownload ? 'noKoreanYet' : can.device === 'ready' ? 'noKorean' : 'none');
      const told = r.onDevice || await world.told();
      if (run !== r) return;
      if (told) return await listen(r);
      r.phase = 'asking';
      draw(r);
    } catch {
      if (run === r) close(r, 'other');
    }
  }

  async function listen(r: Run) {
    r.phase = 'starting';
    r.sent = true;
    r.release = world.hold();
    draw(r);
    if (!await native.start(r.id, r.onDevice, LANGUAGE)) close(r, 'other');
  }

  function close(r: Run, note: VoiceNote | null) {
    if (run !== r) return;
    run = null;
    r.release();
    last = r.added.length ? { tag: r.tag, target: r.target, added: r.added, known: r.known } : null;
    placed(r.target, { note: r.rest ? 'full' : note, rest: r.rest });
    r.settle();
    if (last && !r.rest && !r.left && !hurried(r) && (!note || note === 'quiet')) void tidyUp(last);
  }

  async function tidyUp(put: Put) {
    const raw = oneStretch(put.added)?.text.trim() ?? '';
    if (!worthTidying(raw)) return;
    const asking = new AbortController();
    const answer = put.target.tidy?.(raw, asking.signal);
    if (!answer) return;
    request = asking;
    show(put.target, { canUndo: true, tidy: 'asking' });
    clearNote();
    const late = new Promise<string>((done) => { clearNote = world.after(TIDY_MS, () => done('')); });
    const tidy = (await Promise.race([answer.catch(() => ''), late])).trim();
    if (request !== asking) return;
    if (!tidyFits(raw, tidy)) {
      request = null;
      asking.abort();
      return placed(put.target, { tidy: 'failed' });
    }
    put.words = { raw, tidy };
    const done = tidy === raw || await swap(put, raw, tidy, true, () => request === asking);
    if (request !== asking) return;
    request = null;
    if (tidy === raw) placed(put.target, {});
    else swapped(put, done ? 'tidy' : null);
  }

  /** Without a time limit: the other words stay one tap away until these are changed. */
  function swapped(put: Put, tidy: 'tidy' | 'raw' | null) {
    if (!tidy) forget();
    clearNote();
    show(tidy && put.target, tidy ? { canUndo: true, tidy } : {});
  }

  /** The other words in the place of these. False if the owner has changed them, or the box is gone or full. */
  async function swap(put: Put, from: string, to: string, wait: boolean, wanted: () => boolean): Promise<boolean> {
    swapping = true;
    try {
      for (let tries = 0; tries < 60; tries++) {
        const field = await read(put);
        if (!field || !wanted()) return false;
        if (wait) {
          await new Promise<void>((done) => { world.after(TYPING_MS, done); });
          const later = await read(put);
          if (!later || !wanted()) return false;
          if (later.text !== field.text) continue;
        }
        const next = swapSpoken(followEdit(put.known, field.text, put.added), from, to);
        if (!next || field.text.length - from.length + to.length > (put.target.max?.() ?? Infinity)) return false;
        if (await native.replaceInField(put.tag, field.text, next.start, next.end, to, false).catch(() => false)) {
          put.added = next.added;
          put.known = field.text.slice(0, next.start) + to + field.text.slice(next.end);
          return true;
        }
      }
      return false;
    } finally {
      swapping = false;
    }
  }

  /** Leaves the words as they are now. */
  function dropTidy(target: VoiceTarget) {
    if (run || owner !== target || !state.tidy) return;
    const asked = !!request;
    request?.abort();
    request = null;
    if (asked) return placed(target, {});
    forget();
    show(null, {});
  }

  function onEvent(event: VoiceEvent) {
    const r = run;
    if (!r || event.id !== r.id) return;
    if (event.type === 'ready') {
      if (r.phase === 'starting') r.phase = 'listening';
    } else if (event.type === 'partial') {
      r.partial = event.text;
    } else if (event.type === 'final') {
      r.partial = '';
      r.heard = true;
      r.waiting = joinSpoken(r.waiting, event.text);
    } else {
      r.end = event.text;
      r.phase = 'finishing';
      // Timers stand still once the app has left the screen.
      if (hurried(r)) r.wake();
    }
    draw(r);
    if (event.type === 'final' || event.type === 'end') void place(r);
  }

  const hurried = (r: Run) => r.end === 'background' || r.end === 'call';
  const read = (r: { tag: number }) => native.readField(r.tag).catch(() => null);
  const pause = (r: Run) => new Promise<void>((done) => {
    r.wake = done;
    world.after(TYPING_MS, done);
  });

  /** Puts the waiting words in, one lot after the other. While the owner types they wait for a pause. */
  async function place(r: Run) {
    if (r.placing) return;
    r.placing = true;
    let missed = 0;
    while (run === r && r.waiting) {
      let field = await read(r);
      if (run !== r) return;
      if (field && !hurried(r) && (field.composing || field.text !== r.known)) {
        await pause(r);
        const later = await read(r);
        if (run !== r) return;
        if (later && later.text !== field.text && !hurried(r)) continue;
        field = later;
      }
      if (!field || missed > 20) {
        const words = joinSpoken(r.waiting, r.partial);
        r.waiting = '';
        void native.finish();
        close(r, null);
        world.lost(words);
        return;
      }
      r.added = followEdit(r.known, field.text, r.added);
      r.known = field.text;
      const words = r.waiting;
      const end = field.text.length;
      const [from, to] = field.focused || r.atCursor ? [field.start, field.end] : [end, end];
      const change = placeSpoken(field.text, from, to, words, r.target.max?.());
      if (change.insert) {
        const done = await native.replaceInField(r.tag, field.text, change.start, change.end, change.insert, true).catch(() => false);
        if (!done) {
          missed++;
          continue;
        }
        const next = field.text.slice(0, change.start) + change.insert + field.text.slice(change.end);
        r.added = [...followEdit(field.text, next, r.added), { at: change.start, text: change.insert, over: field.text.slice(change.start, change.end) }];
        r.known = next;
      }
      r.waiting = r.waiting.slice(words.length).trimStart();
      if (change.rest) {
        r.rest = joinSpoken(r.rest, change.rest);
        if (r.end === null) void native.finish();
      }
      draw(r);
    }
    r.placing = false;
    if (run === r && r.end !== null) ended(r, r.end);
  }

  function ended(r: Run, why: string) {
    if (r.onDevice && !r.heard && (why === 'language' || why === 'other')) {
      // The recogniser inside the phone cannot do it after all. The usual one asks first, if it has not.
      deviceFailed = true;
      run = null;
      r.release();
      r.settle();
      void begin(r.target);
      return;
    }
    const notes: Record<string, VoiceNote | null> = {
      stopped: r.heard ? null : 'nothing', quiet: r.heard ? 'quiet' : 'nothing', background: null, call: 'call', network: 'network',
      // Without a network the usual recogniser says this too, for want of a download.
      language: r.canDownload ? 'noKoreanYet' : 'noKorean', busy: 'busy', microphone: 'microphone', permission: 'microphone',
    };
    close(r, why in notes ? notes[why] : 'other');
  }

  function stop() {
    const r = run;
    if (!r || r.phase === 'finishing') return;
    if (!r.sent) return close(r, null);
    r.phase = 'finishing';
    draw(r);
    void native.stop();
  }

  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: (target: VoiceTarget) => (owner === target ? state : VOICE_IDLE),
    async toggle(target: VoiceTarget) {
      const now = run;
      if (now?.target === target) return stop();
      if (now) {
        // Another box: its words go in first.
        if (now.sent) void native.finish();
        else close(now, null);
        await now.settled;
        if (run) return;
      }
      await begin(target);
    },
    /** The screen went away or lost the front. */
    stopFor(target: VoiceTarget) {
      if (run?.target !== target) return dropTidy(target);
      run.left = true;
      stop();
    },
    /** The app left the screen: nothing is sent or waited for behind the owner's back. */
    away() { if (request && owner) dropTidy(owner); },
    /** Called by a box with `tidy` for every change of its text: once the spoken words are changed, both versions are done with. */
    async typed() {
      const put = last;
      if (!put || run || swapping || !state.tidy || state.tidy === 'failed') return;
      const field = await read(put);
      if (!field || last !== put || swapping || !state.tidy) return;
      put.added = followEdit(put.known, field.text, put.added);
      put.known = field.text;
      const words = put.words && state.tidy !== 'asking' ? put.words[state.tidy === 'tidy' ? 'tidy' : 'raw'] : null;
      const now = oneStretch(put.added);
      if (now && (!words || now.text.trim() === words)) return;
      forget();
      show(null, {});
    },
    /** From the tidy words to those really said, and back. */
    async other() {
      const put = last;
      if (!put?.words || swapping || (state.tidy !== 'tidy' && state.tidy !== 'raw')) return;
      const { raw, tidy } = put.words;
      const back = state.tidy === 'tidy';
      const done = await swap(put, back ? tidy : raw, back ? raw : tidy, false, () => last === put);
      if (last === put) swapped(put, done ? back ? 'raw' : 'tidy' : null);
    },
    /** The box is gone for good. */
    leave(target: VoiceTarget) {
      const r = run;
      if (r?.target === target) {
        run = null;
        r.release();
        if (r.sent) void native.finish();
        r.settle();
        const words = joinSpoken(r.rest, joinSpoken(r.waiting, r.partial));
        if (words) world.lost(words);
      }
      if (owner === target) {
        forget();
        show(null, {});
      }
    },
    /** Its text was sent or saved: there is nothing left to take back. Words that did not fit stay. */
    done(target: VoiceTarget) {
      if (run || owner !== target || state.rest) return;
      forget();
      show(null, {});
    },
    accept() {
      const r = run;
      if (r?.phase !== 'asking') return;
      world.setTold();
      listen(r).catch(() => close(r, 'other'));
    },
    decline() { if (run?.phase === 'asking') close(run, null); },
    /** After a tap on the button that says it downloads. */
    async download() {
      const asking = run?.phase === 'asking' ? run : null;
      const target = asking?.target ?? owner;
      const sent = await native.download(LANGUAGE).catch(() => false);
      const note = sent ? 'downloading' : 'other';
      if (asking) return close(asking, note);
      if (run || !target) return;
      show(target, { note });
      clearNote();
      clearNote = world.after(NOTE_MS, () => show(null, {}));
    },
    /** Takes the words of the last dictation out again. What was typed since stays. */
    async undo() {
      const put = last;
      forget();
      show(null, {});
      for (let tries = 0; put && tries < 5; tries++) {
        const field = await read(put);
        if (!field) return;
        put.added = followEdit(put.known, field.text, put.added);
        put.known = field.text;
        const change = changeBetween(field.text, withoutSpoken(field.text, put.added));
        if (change.start === change.end && !change.insert) return;
        if (await native.replaceInField(put.tag, field.text, change.start, change.end, change.insert, false).catch(() => false)) return;
      }
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
