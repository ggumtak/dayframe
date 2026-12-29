import type { VoiceEvent, VoiceInput } from '../../../modules/voice-input';
import { type Added, changeBetween, followEdit, joinSpoken, placeSpoken, withoutSpoken } from './text.ts';

export type VoicePhase = 'idle' | 'asking' | 'starting' | 'listening' | 'finishing';
export type VoiceNote = 'nothing' | 'quiet' | 'call' | 'network' | 'busy' | 'microphone' | 'other' | 'none' | 'noKorean' | 'noKoreanYet'
  | 'downloading' | 'denied' | 'blocked' | 'full';

/** A text box that can be spoken into. */
export interface VoiceTarget {
  /** Its React tag, null while it is not on screen. */
  field: () => number | null;
  max?: () => number | undefined;
}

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
export const VOICE_IDLE: VoiceState = { phase: 'idle', shown: '', note: null, rest: '', canUndo: false, canDownload: false };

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
  end: string | null;
  placing: boolean;
  /** Ends a wait for a typing pause. */
  wake: () => void;
  release: () => void;
  settled: Promise<void>;
  settle: () => void;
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
  let last: { tag: number; added: Added[]; known: string } | null = null;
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
  }

  async function begin(target: VoiceTarget) {
    forget();
    const tag = target.field();
    if (tag === null) return;
    let settle = () => {};
    const settled = new Promise<void>((done) => { settle = done; });
    const r: Run = {
      id: ++ids, target, tag, phase: 'starting', onDevice: false, sent: false, canDownload: false, partial: '', waiting: '', heard: false, rest: '',
      added: [], known: '', atCursor: false, end: null, placing: false, wake: () => {}, release: () => {}, settled, settle,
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
    last = r.added.length ? r : null;
    show(r.target, { note: r.rest ? 'full' : note, rest: r.rest, canUndo: !!last });
    clearNote();
    clearNote = world.after(r.rest ? REST_MS : NOTE_MS, () => {
      last = null;
      show(null, {});
    });
    r.settle();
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
      language: 'noKorean', busy: 'busy', microphone: 'microphone', permission: 'microphone',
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
    stopFor(target: VoiceTarget) { if (run?.target === target) stop(); },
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
