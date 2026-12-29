import type { VoiceEvent, VoiceInput } from '../../../modules/voice-input';
import { type Added, addSpoken, changeBetween, follow, joinSpoken, placeSpoken, withoutSpoken } from './text.ts';
import { oneStretch, swapSpoken, tidyFits, worthTidying } from './tidy.ts';

export type VoicePhase = 'idle' | 'asking' | 'starting' | 'listening' | 'finishing';
export type VoiceNote = 'nothing' | 'quiet' | 'call' | 'network' | 'busy' | 'microphone' | 'other' | 'none' | 'noKorean' | 'noKoreanYet'
  | 'downloading' | 'denied' | 'blocked' | 'full' | 'noUndo';

/** A text box that can be spoken into. */
export interface VoiceTarget {
  /** Its React tag, null while it is not on screen. */
  field: () => number | null;
  max?: () => number | undefined;
  /** What takes the filler out of what was said. Asked for right before it is used, null while it is not wanted. */
  tidy?: () => Promise<((spoken: string, signal: AbortSignal) => Promise<string>) | null>;
  /** Changes spoken words before they go in. */
  write?: (spoken: string) => string;
  /** For a box that loses its text with its screen: what is in it now. */
  unsent?: () => string;
}

/** Being tidied, which words are in the box now, or left as they were because it did not work. */
export type VoiceTidy = 'asking' | 'tidy' | 'raw' | 'failed';

export interface VoiceState {
  phase: VoicePhase;
  /** Words heard that are not in the box yet. */
  shown: string;
  note: VoiceNote | null;
  /** They wait for the end of a syllable the owner is typing. */
  holding: boolean;
  /** Words that did not fit, or that undo could not bring back. */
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
  /** Whether the app is in front, after a moment for Android's question to go away. */
  front: () => Promise<boolean>;
  /** Keeps an update from restarting the app, and `awake` the screen on. Call the result when it is over. */
  hold: () => () => void;
  awake: () => () => void;
  /** The box is gone. These words were not in it yet, or with `unsent` were not sent. */
  lost: (words: string, unsent: boolean) => void;
  after: (ms: number, run: () => void) => () => void;
}

const LANGUAGE = 'ko-KR';
/** Nobody types for this long: words may go in without breaking a syllable. */
const TYPING_MS = 700;
const NOTE_MS = 20_000;
const REST_MS = 60_000;
const TIDY_MS = 90_000;
const SETTLE_MS = 1500;
/** So many pauses for a syllable that stays open: then the tidy words are only offered. */
const HELD = 8;
export const VOICE_IDLE: VoiceState = {
  phase: 'idle', shown: '', holding: false, note: null, rest: '', canUndo: false, canDownload: false, tidy: null,
};

/** What was said into a box, followed through everything that is typed there. */
interface Put {
  tag: number;
  target: VoiceTarget;
  added: Added[];
  /** All that went in, as it went in. */
  said: string;
  /** The box as it was last seen. */
  known: string;
  /** False once typed and spoken letters cannot be told apart. */
  sure: boolean;
  words?: { raw: string; tidy: string };
}

interface Run extends Put {
  id: number;
  phase: VoicePhase;
  onDevice: boolean;
  /** Android's question may stand in front of the app. */
  dialog: boolean;
  sent: boolean;
  canDownload: boolean;
  partial: string;
  waiting: string;
  holding: boolean;
  heard: boolean;
  rest: string;
  atCursor: boolean;
  /** Its screen or the app was left behind: nothing waits any more, and nothing is sent. */
  left: boolean;
  /** The owner wants the words in, whatever is being typed. */
  now: boolean;
  end: string | null;
  placing: boolean;
  /** Ends a wait for a typing pause. */
  wake: () => void;
  release: () => void;
  sleep: () => void;
  settled: Promise<void>;
  settle: () => void;
}

const nothing = () => {};
const once = (run: () => void) => () => { const now = run; run = nothing; now(); };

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
  /** The words said into boxes that lose them, until they are sent. */
  const unsent = new Map<VoiceTarget, string[]>();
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
    if (run === r) show(r.target, { phase: r.phase, shown: joinSpoken(r.waiting, r.partial), holding: r.holding, canDownload: r.canDownload });
  }
  function forget() {
    clearNote();
    last = null;
    request?.abort();
    request = null;
    void native.leaveField().catch(nothing);
  }
  /** The words are in the box. For a while they can be taken out again. */
  function placed(target: VoiceTarget, next: Partial<VoiceState>) {
    show(target, { ...next, canUndo: !!last });
    clearNote();
    clearNote = world.after(next.rest ? REST_MS : NOTE_MS, () => {
      forget();
      show(null, {});
    });
  }
  /** Reads the box, and which letters in it are the spoken ones. */
  async function look(put: Put, settle = false) {
    const field = await native.readField(put.tag, settle).catch(() => null);
    if (!field) return null;
    const { added, sure } = follow(put.known, field.text, put.added, field.edits);
    put.added = added;
    put.sure &&= sure;
    put.known = field.text;
    return field;
  }

  /** `usual`: the recogniser inside the phone has just failed. The next dictation tries it again. */
  async function begin(target: VoiceTarget, usual = false) {
    forget();
    const tag = target.field();
    if (tag === null) return;
    let settle = () => {};
    const settled = new Promise<void>((done) => { settle = done; });
    const r: Run = {
      id: ++ids, target, tag, phase: 'starting', onDevice: false, dialog: false, sent: false, canDownload: false, partial: '', waiting: '',
      holding: false, heard: false, rest: '', added: [], said: '', known: '', sure: true, atCursor: false, left: false, now: false, end: null,
      placing: false, wake: nothing, release: nothing, sleep: nothing, settled, settle,
    };
    run = r;
    draw(r);
    try {
      // Before any question on screen takes the focus away from the box. The tap ends a syllable that was being typed.
      const field = await native.readField(tag, true);
      if (run !== r) return;
      r.known = field.text;
      r.atCursor = field.focused;
      r.dialog = true;
      const allowed = await world.permission();
      const front = allowed === 'granted' && await world.front();
      r.dialog = false;
      if (run !== r) return;
      if (!front) return close(r, allowed === 'granted' ? null : allowed);
      const can = await native.check(LANGUAGE);
      if (run !== r) return;
      r.onDevice = can.device === 'ready' && !usual;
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
    r.release = once(world.hold());
    r.sleep = once(world.awake());
    draw(r);
    if (!await native.start(r.id, r.onDevice, LANGUAGE)) close(r, r.left ? null : 'other');
  }

  function close(r: Run, note: VoiceNote | null) {
    if (run !== r) return;
    run = null;
    r.release();
    r.sleep();
    last = r.added.length ? { tag: r.tag, target: r.target, added: r.added, said: r.said, known: r.known, sure: r.sure } : null;
    if (!last) forget();
    placed(r.target, { note: r.rest ? 'full' : note, rest: r.rest });
    r.settle();
    if (last && !r.rest && !urgent(r) && (!note || note === 'quiet')) void tidyUp(last);
  }

  async function tidyUp(put: Put) {
    const raw = put.said.trim();
    if (!put.target.tidy || !worthTidying(raw)) return;
    const asking = new AbortController();
    request = asking;
    const ask = await put.target.tidy().catch(() => null);
    // Words the owner has changed or deleted meanwhile are nobody's business.
    const field = ask && request === asking && await look(put);
    if (request !== asking) return;
    if (!ask || !field || !put.sure || oneStretch(put.added)?.text !== put.said) {
      request = null;
      return;
    }
    const answer = ask(raw, asking.signal);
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
    if (tidy === raw) {
      request = null;
      return placed(put.target, {});
    }
    const done = await swap(put, raw, tidy, true, () => request === asking);
    if (request !== asking) return;
    request = null;
    // A syllable stayed open: the owner can put the tidy words in with a tap.
    swapped(put, done === 'held' ? 'raw' : done ? 'tidy' : null);
  }

  /** Without a time limit: the other words stay one tap away until these are changed. */
  function swapped(put: Put, tidy: 'tidy' | 'raw' | null) {
    if (!tidy) forget();
    clearNote();
    show(tidy && put.target, tidy ? { canUndo: true, tidy } : {});
  }

  /** The other words in the place of these. False if the owner has changed them, or the box is gone or full. */
  async function swap(put: Put, from: string, to: string, wait: boolean, wanted: () => boolean): Promise<boolean | 'held'> {
    swapping = true;
    try {
      for (let tries = 0, held = 0; tries < 60; tries++) {
        const before = put.known;
        if (wait) await new Promise<void>((done) => { world.after(TYPING_MS, done); });
        const field = await look(put);
        if (!field || !put.sure || !wanted()) return false;
        if (wait && field.composing && ++held > HELD) return 'held';
        if (wait && (field.composing || field.text !== before)) continue;
        const next = swapSpoken(put.added, from, to);
        if (!next || field.text.length - from.length + to.length > (put.target.max?.() ?? Infinity)) return false;
        if (await native.replaceInField(put.tag, {
          expected: field.text, start: next.start, end: next.end, insert: to, follow: false, atSelection: false, force: !wait,
        }).catch(() => false)) {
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
    if (run || owner !== target) return;
    const asked = !!request;
    request?.abort();
    request = null;
    if (!state.tidy) return;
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
      r.sleep();
      // Timers stand still once the app has left the screen.
      if (urgent(r)) r.wake();
    }
    draw(r);
    if (event.type === 'final' || event.type === 'end') void place(r);
  }

  const urgent = (r: Run) => r.left || r.now || r.end === 'background' || r.end === 'call';
  const pause = (r: Run) => new Promise<void>((done) => {
    r.wake = done;
    world.after(TYPING_MS, done);
  });
  const outstanding = (r: Run) => joinSpoken(r.rest, joinSpoken(r.waiting, r.partial));

  /** The box is gone with these words, and with those in it that nobody sent. */
  function gone(target: VoiceTarget, words: string) {
    const text = target.unsent?.().trim() ?? '';
    const said = unsent.get(target)?.some((part) => part.split(/\s+/).some((word) => word && text.includes(word)));
    unsent.delete(target);
    const all = said ? joinSpoken(text, words) : words;
    if (all) world.lost(all, !!said);
  }

  /** Puts the waiting words in, one lot after the other. While the owner types they wait for a pause. */
  async function place(r: Run) {
    if (r.placing) return;
    r.placing = true;
    let missed = 0;
    let paused = false;
    while (run === r && r.waiting) {
      const before = r.known;
      const field = await look(r);
      if (run !== r) return;
      if (field && !urgent(r) && (field.composing || field.text !== before)) {
        r.holding = paused && field.composing;
        draw(r);
        paused = true;
        await pause(r);
        continue;
      }
      if (!field || missed > 20) {
        const words = joinSpoken(r.waiting, r.partial);
        r.waiting = '';
        void native.finish();
        close(r, null);
        gone(r.target, words);
        return;
      }
      const words = r.waiting;
      const end = field.text.length;
      const atSelection = field.focused || r.atCursor;
      const [from, to] = atSelection ? [field.start, field.end] : [end, end];
      const change = placeSpoken(field.text, from, to, r.target.write?.(words) ?? words, r.target.max?.());
      if (change.insert) {
        const done = await native.replaceInField(r.tag, {
          expected: field.text, start: change.start, end: change.end, insert: change.insert, follow: true, atSelection, force: urgent(r),
        }).catch(() => false);
        if (!done) {
          missed++;
          continue;
        }
        r.added = addSpoken(field.text, change, r.added);
        r.said += change.insert;
        r.known = field.text.slice(0, change.start) + change.insert + field.text.slice(change.end);
        if (r.target.unsent) unsent.set(r.target, [...(unsent.get(r.target) ?? []), change.insert]);
      }
      r.waiting = r.waiting.slice(words.length).trimStart();
      r.holding = r.now = paused = false;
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
    if (r.onDevice && !r.heard && !r.left && (why === 'language' || why === 'other')) {
      // The recogniser inside the phone cannot do it after all. The usual one asks first, if it has not.
      run = null;
      r.release();
      r.sleep();
      r.settle();
      void begin(r.target, true);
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
    // The tap shows that nobody is typing just now.
    void look(r, true);
    void native.stop();
  }

  /** Whatever was said goes into the box at once, and nothing more is heard. Gives the text of the box then. */
  async function settle(target: VoiceTarget): Promise<string | null> {
    const r = run;
    if (r?.target !== target) {
      dropTidy(target);
      return null;
    }
    if (!r.sent) {
      close(r, null);
      return null;
    }
    r.left = true;
    r.wake();
    if (r.end === null) void native.finish();
    await Promise.race([r.settled, new Promise<void>((done) => { world.after(SETTLE_MS, done); })]);
    return r.known;
  }

  /** Ends a dictation without putting anything in. */
  function abandon(r: Run) {
    run = null;
    r.release();
    r.sleep();
    if (r.sent) void native.finish();
    r.settle();
  }

  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: (target: VoiceTarget) => (owner === target ? state : VOICE_IDLE),
    async toggle(target: VoiceTarget) {
      const now = run;
      if (now?.target === target) return stop();
      if (now) {
        // Another box: its words go in first.
        await settle(now.target);
        if (run) return;
      }
      await begin(target);
    },
    settle,
    /** Puts the words in although a syllable is still open. */
    insertNow() {
      if (!run?.holding) return;
      run.now = true;
      run.wake();
    },
    /** The screen went away or lost the front. */
    stopFor(target: VoiceTarget) {
      const r = run;
      if (r?.target !== target) return dropTidy(target);
      r.left = true;
      r.wake();
      stop();
    },
    /** The app left the screen: nothing is started, sent or waited for behind the owner's back. */
    away() {
      const r = run;
      if (!r) {
        if (request && owner) dropTidy(owner);
      } else if (r.sent) {
        r.left = true;
        r.wake();
      } else if (!r.dialog) close(r, null);
    },
    /** Called by a box with `tidy` for every change of its text: once the spoken words are changed, both versions are done with. */
    async typed() {
      const put = last;
      if (!put || run || swapping || !state.tidy || state.tidy === 'failed') return;
      const field = await look(put);
      if (!field || last !== put || swapping || !state.tidy) return;
      const words = put.words && state.tidy !== 'asking' ? put.words[state.tidy === 'tidy' ? 'tidy' : 'raw'] : null;
      const now = oneStretch(put.added);
      if (put.sure && now?.text.trim() && (!words || now.text.trim() === words)) return;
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
      if (last !== put) return;
      if (done) return swapped(put, back ? 'raw' : 'tidy');
      forget();
      if (back) placed(put.target, { note: 'noUndo', rest: raw });
      else show(null, {});
    },
    /** The box is gone for good. */
    leave(target: VoiceTarget) {
      const r = run;
      const words = r?.target === target ? outstanding(r) : owner === target ? state.rest : '';
      if (r?.target === target) abandon(r);
      gone(target, words);
      if (owner === target) {
        forget();
        show(null, {});
      }
    },
    /** What the box is for was deleted, and the words with it. `tag`: only if they were for this one. */
    drop(target: VoiceTarget, tag: number | null) {
      const r = run;
      if (r?.target === target && r.tag === tag) abandon(r);
      else if (run || owner !== target || last?.tag !== tag) return;
      forget();
      show(null, {});
    },
    /** Its text was sent or saved: there is nothing left to take back. Words that did not fit stay. */
    done(target: VoiceTarget) {
      if (run) return;
      unsent.delete(target);
      if (owner !== target || state.rest) return;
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
      if (!put) return;
      clearNote();
      last = null;
      request?.abort();
      request = null;
      show(null, {});
      for (let tries = 0; tries < 5; tries++) {
        const field = await look(put);
        if (run || last) return;
        if (!field) return forget();
        if (!put.sure) break;
        const text = withoutSpoken(field.text, put.added);
        const change = changeBetween(field.text, text);
        if (text === field.text) return forget();
        if (text.length > Math.max(field.text.length, put.target.max?.() ?? Infinity)) break;
        if (await native.replaceInField(put.tag, {
          expected: field.text, ...change, follow: false, atSelection: false, force: true,
        }).catch(() => false)) return forget();
      }
      // Rather nothing than somebody's typing gone. What the words had replaced can still be copied.
      forget();
      placed(put.target, { note: 'noUndo', rest: put.added.map((item) => item.over).join(' ').trim() });
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
