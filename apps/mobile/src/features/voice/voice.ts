import type { Replacement, VoiceEvent, VoiceInput } from '../../../modules/voice-input';
import { changeBetween, joinSpoken, placeSpoken } from './text.ts';
import { tidyFits, worthTidying } from './tidy.ts';

export type VoicePhase = 'idle' | 'asking' | 'starting' | 'listening' | 'finishing';
export type VoiceNote = 'nothing' | 'quiet' | 'call' | 'network' | 'busy' | 'microphone' | 'other' | 'none' | 'noKorean' | 'noKoreanYet'
  | 'downloading' | 'denied' | 'blocked' | 'full';

type Tidy = (spoken: string, signal: AbortSignal) => Promise<string>;

/** What is spoken into: a text box, for one chat, day, week or draft. For the next of those it is another target. */
export interface VoiceTarget {
  of?: string;
  /** The same for all targets of one box, which turns from one to the next. */
  box?: object;
  /** The React tag of the box, null while it is not on screen. */
  field: () => number | null;
  max?: () => number | undefined;
  /** What takes the filler out of what was said, null while it is not wanted. Asked for as the microphone goes off. */
  tidy?: () => Tidy | null;
  /** Changes spoken words before they go in. */
  write?: (spoken: string) => string;
  /** For a box that loses its text with its screen: the text, and whether spoken words are in it. */
  unsent?: { text: () => string; spoken: boolean };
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
  /** Words that did not fit. */
  rest: string;
  canUndo: boolean;
  /** What spoken words were put over, once the box was changed by hand and undo is no longer safe. */
  over: string;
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
  /** The box was left. These words were not in it yet, or with `unsent` were not sent. */
  lost: (words: string, unsent: boolean) => void;
  after: (ms: number, run: () => void) => () => void;
}

const LANGUAGE = 'ko-KR';
/** Nobody types for this long: words may go in without breaking a syllable. */
const TYPING_MS = 700;
const NOTE_MS = 20_000;
/** A text event that is on its way comes sooner than this. Later the same text can only be typed. */
const LATE_MS = 400;
const REST_MS = 60_000;
const TIDY_MS = 90_000;
/** So many tries while a syllable stays open: then the tidy words are only offered. */
const HELD = 8;
export const VOICE_IDLE: VoiceState = {
  phase: 'idle', shown: '', holding: false, note: null, rest: '', canUndo: false, over: '', canDownload: false, tidy: null,
};

/** `turned`: the box has its text for something else now. `gone`: its text went, or was replaced. */
type Leaving = 'covered' | 'turned' | 'gone';

/** What one dictation put into its box. */
interface Put {
  target: VoiceTarget;
  tag: number;
  /** The box before the first of these words and after the last. Undo needs it to hold exactly the second. */
  before: string;
  after: string;
  /** The words where they are, as said (`raw`) and as put in. Null once they stand in more than one place. */
  piece: { at: number; text: string; raw: string } | null;
  over: string;
  changed: boolean;
  tidy?: string;
}

/** A change of a box that the screen has not heard of: its text event is still to come. */
interface Written {
  target: VoiceTarget;
  tag: number;
  after: string;
  /** What of the spoken words it puts in, and how many waiting letters that uses up. */
  words: string;
  took: number;
  seen: boolean;
  /** The text of the box went meanwhile, or belongs to something else now. */
  stale: boolean;
  done: Promise<boolean>;
}

interface Run {
  id: number;
  target: VoiceTarget;
  tag: number;
  phase: VoicePhase;
  onDevice: boolean;
  /** The one inside the phone has just failed: this start is not the owner's tap. */
  again: boolean;
  /** Android's question may stand in front of the app. */
  dialog: boolean;
  sent: boolean;
  canDownload: boolean;
  partial: string;
  waiting: string;
  /** The box as it was last seen. */
  text: string;
  atCursor: boolean;
  put: Put | null;
  rest: string;
  heard: boolean;
  holding: boolean;
  /** The owner wants the words in, whatever is being typed. */
  now: boolean;
  tidy?: Tidy | null;
  end: string | null;
  placing: boolean;
  /** Ends a wait for a typing pause. */
  wake: () => void;
  release: () => void;
  sleep: () => void;
}

const nothing = () => {};
const once = (run: () => void) => () => { const now = run; run = nothing; now(); };

/**
 * One dictation at a time for the whole app, for one target. Its words go into the box through the native field, as the
 * keyboard's do. When the target is left, cleared or covered it is over at once, and nothing it still says goes in
 * anywhere. Nothing is sent, saved or kept here.
 */
export function createVoice(world: VoiceWorld) {
  const { native } = world;
  let run: Run | null = null;
  let owner: VoiceTarget | null = null;
  let state = VOICE_IDLE;
  let last: Put | null = null;
  let request: AbortController | null = null;
  /** The change on its way to the box, and all whose text event is, in the order they were made. */
  let writing: Written | null = null;
  let unseen: Written[] = [];
  let ids = 0;
  let clearNote = nothing;
  const listeners = new Set<() => void>();

  native.addListener('voice', onEvent);

  function show(target: VoiceTarget | null, next: Partial<VoiceState> = {}) {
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
  }
  function idle() {
    forget();
    show(null);
  }
  /** What can still be done about the words in the box, for a while. The other version of them stays until it is used up. */
  function placed(target: VoiceTarget, next: Partial<VoiceState> = {}) {
    clearNote();
    const over = last?.changed ? last.over : '';
    const canUndo = !!last && !last.changed;
    if (!canUndo && !over && !next.note && !next.rest) return idle();
    show(target, { ...next, canUndo, over });
    if (next.tidy === 'tidy' || next.tidy === 'raw') return;
    clearNote = world.after(next.rest ? REST_MS : NOTE_MS, idle);
  }

  async function write(target: VoiceTarget, tag: number, change: Partial<Replacement> & Pick<Replacement, 'expected' | 'start' | 'end' | 'insert'>, words = '', took = 0): Promise<string | null> {
    const after = change.expected.slice(0, change.start) + change.insert + change.expected.slice(change.end);
    const now: Written = { target, tag, after, words, took, seen: false, stale: false, done: Promise.resolve(false) };
    writing = now;
    // Android tells of no change that leaves the same text.
    if (after === change.expected) now.seen = true;
    else unseen.push(now);
    now.done = native.replaceInField(tag, { follow: false, force: false, focused: null, from: null, to: null, ...change }).catch(() => false);
    const done = await now.done;
    if (writing === now) writing = null;
    if (!done) unseen = unseen.filter((other) => other !== now);
    return done ? after : null;
  }

  async function begin(target: VoiceTarget, again = false) {
    forget();
    const tag = target.field();
    if (tag === null) return;
    const r: Run = {
      id: ++ids, target, tag, phase: 'starting', onDevice: false, again, dialog: false, sent: false, canDownload: false, partial: '', waiting: '',
      text: '', atCursor: false, put: null, rest: '', heard: false, holding: false, now: false, end: null, placing: false,
      wake: nothing, release: nothing, sleep: nothing,
    };
    run = r;
    unseen = [];
    draw(r);
    try {
      const can = await native.check(LANGUAGE);
      if (run !== r) return;
      r.onDevice = can.device === 'ready' && !again;
      r.canDownload = can.device === 'downloadable';
      if (!r.onDevice && !can.phone) return close(r, r.canDownload ? 'noKoreanYet' : can.device === 'ready' ? 'noKorean' : 'none');
      // Before any question on screen takes the focus away from the box.
      r.atCursor = (await native.readField(tag, false)).focused;
      if (run !== r) return;
      r.dialog = true;
      const allowed = await world.permission();
      const front = allowed === 'granted' && await world.front();
      r.dialog = false;
      if (run !== r) return;
      if (!front) return close(r, allowed === 'granted' ? null : allowed);
      const told = r.onDevice || await world.told();
      if (run !== r) return;
      if (told) return await listen(r);
      r.phase = 'asking';
      draw(r);
    } catch {
      close(r, 'other');
    }
  }

  async function listen(r: Run) {
    r.phase = 'starting';
    draw(r);
    // The owner's tap ends a syllable that was being typed. A start by itself does not.
    r.text = (await native.readField(r.tag, !r.again)).text;
    if (run !== r) return;
    r.sent = true;
    r.release = once(world.hold());
    r.sleep = once(world.awake());
    if (!await native.start(r.id, r.onDevice, LANGUAGE)) close(r, 'other');
  }

  /** The microphone goes off now. */
  function quit(r: Run) {
    run = null;
    r.wake();
    r.release();
    r.sleep();
  }

  function close(r: Run, note: VoiceNote | null) {
    if (run !== r) return;
    quit(r);
    last = r.put;
    placed(r.target, { note: r.rest ? 'full' : note, rest: r.rest });
    if (r.put && r.tidy && !r.rest && (!note || note === 'quiet')) void tidyUp(r.put, r.tidy);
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
      if (event.text === 'background') return pause(r.target);
      r.end = event.text;
      off(r);
      r.sleep();
    }
    draw(r);
    if (event.type === 'final' || event.type === 'end') void place(r);
  }

  /** From here on it is not listening: what the switch for the AI says now is what the owner saw while speaking. */
  function off(r: Run) {
    r.phase = 'finishing';
    if (r.tidy === undefined) r.tidy = r.target.tidy?.() ?? null;
  }

  /** Puts the waiting words in, one lot after the other. While the owner types they wait for a pause. */
  async function place(r: Run) {
    if (r.placing) return;
    r.placing = true;
    let missed = 0, paused = false;
    while (run === r && r.waiting) {
      const field = await native.readField(r.tag, false).catch(() => null);
      if (run !== r) return;
      if (!field || missed > 20) return leave(r.target, true);
      const typing = field.composing || field.text !== r.text;
      r.text = field.text;
      if (typing && !r.now) {
        r.holding = paused && field.composing;
        draw(r);
        paused = true;
        await new Promise<void>((done) => {
          r.wake = done;
          world.after(TYPING_MS, done);
        });
        continue;
      }
      const { text, focused } = field, { target, waiting: words } = r;
      const atCursor = focused || r.atCursor;
      const [from, to] = atCursor ? [field.start, field.end] : [text.length, text.length];
      const same = r.put?.after === text ? r.put : null;
      // Right behind the words before: a time of the day may have been cut in two there.
      const piece = same?.piece && from === to && same.piece.at + same.piece.text.length === from ? same.piece : null;
      const raw = piece ? joinSpoken(piece.raw, words) : words;
      const change = piece && target.write ? placeSpoken(text, piece.at, to, target.write(raw), target.max?.())
        : placeSpoken(text, from, to, target.write?.(words) ?? words, target.max?.());
      if (change.insert) {
        const { rest } = change;
        const after = await write(target, r.tag, {
          expected: text, start: change.start, end: change.end, insert: change.insert, follow: true, force: r.now, focused,
          ...(atCursor ? { from, to } : {}),
        }, rest && words.endsWith(rest) ? words.slice(0, -rest.length).trimEnd() : words, words.length);
        if (run !== r) return;
        if (after === null) {
          missed++;
          continue;
        }
        r.put = {
          target, tag: r.tag, before: same?.before ?? text, after, changed: false,
          over: [r.put?.over, piece ? '' : text.slice(change.start, change.end)].filter(Boolean).join(' '),
          piece: piece ? { at: piece.at, text: target.write ? change.insert : piece.text + change.insert, raw }
            : same ? null : { at: change.start, text: change.insert, raw },
        };
        r.text = after;
        if (target.unsent) target.unsent.spoken = true;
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
    if (r.onDevice && !r.heard && (why === 'language' || why === 'other')) {
      // The recogniser inside the phone cannot do it after all. The usual one asks first, if it has not.
      quit(r);
      void begin(r.target, true);
      return;
    }
    const notes: Record<string, VoiceNote | null> = {
      stopped: r.heard ? null : 'nothing', quiet: r.heard ? 'quiet' : 'nothing', call: 'call', network: 'network',
      // Without a network the usual recogniser says this too, for want of a download.
      language: r.canDownload ? 'noKoreanYet' : 'noKorean', busy: 'busy', microphone: 'microphone', permission: 'microphone',
    };
    close(r, why in notes ? notes[why] : 'other');
  }

  function stop(r: Run) {
    if (r.phase === 'finishing') return;
    if (!r.sent) return pause(r.target);
    off(r);
    draw(r);
    // The tap shows that nobody is typing just now.
    void native.readField(r.tag, true).catch(nothing);
    void native.stop();
  }

  /** Ends the dictation of a target that is no longer in front, or the request for its words. Text in the box stays. */
  function pause(target: VoiceTarget, how: Leaving = 'covered') {
    const r = run;
    if (r?.target === target) {
      offer(target, r, how);
      quit(r);
      if (r.sent) void native.finish();
      idle();
    } else if (request && owner === target) {
      forgetTidy();
      placed(target);
    }
  }

  /** Words nobody has yet are offered for copying, once. */
  function offer(target: VoiceTarget, r: Run | null, how: Leaving) {
    const box = target.unsent, now = r && writing;
    const rest = r ? r.rest : owner === target ? state.rest : '';
    const waiting = r?.waiting ?? '', partial = r?.partial ?? '';
    // Words whose text event is refused are not in the text of the screen.
    const refused = how === 'covered' ? [] : outdate(target).filter((other) => other !== now).map((other) => other.words);
    const say = (landed: boolean) => {
      const words = [rest, ...refused, landed && now ? waiting.slice(now.took).trimStart() : waiting, partial].reduce(joinSpoken, '');
      if (!words && !(how === 'gone' && box?.spoken)) return;
      if (!box || how !== 'gone') return world.lost(words, false);
      box.spoken = false;
      const all = joinSpoken(box.text().trim(), words);
      if (all) world.lost(all, true);
    };
    if (!now || now.seen || how !== 'covered') say(!!now?.seen);
    else void now.done.then(say);
  }

  /**
   * The target is not the one of the box any more. `gone`: the text went with it. Otherwise the box holds the text for the
   * next target, or keeps it for its own while the microphone goes on to another box.
   */
  function leave(target: VoiceTarget, gone = false) {
    const tag = run?.target === target ? run.tag : unseen.find((other) => other.target === target)?.tag;
    const how = gone ? 'gone' : tag !== undefined && target.field() === tag ? 'turned' : 'covered';
    if (run?.target === target) return pause(target, how);
    offer(target, null, how);
    if (owner === target) idle();
  }

  /** An insertion belongs to the text it was made in. When that is over its text event, if it comes next, is refused. */
  function outdate(target: VoiceTarget): Written[] {
    const late = unseen.filter((other) => other.target === target && !other.stale);
    late.forEach((other) => { other.stale = true; });
    if (late.length) world.after(LATE_MS, () => { unseen = unseen.filter((other) => !late.includes(other)); });
    return late;
  }

  function drop(target: VoiceTarget) {
    if (target.unsent) target.unsent.spoken = false;
    outdate(target);
    if (run?.target === target) {
      const { sent } = run;
      quit(run);
      if (sent) void native.finish();
      idle();
    } else if (owner === target) {
      forget();
      placed(target, { note: state.rest ? 'full' : null, rest: state.rest });
    }
  }

  function forgetTidy() {
    request?.abort();
    request = null;
  }

  async function tidyUp(put: Put, ask: Tidy) {
    const raw = put.piece?.text.trim() ?? '';
    if (put.changed || !worthTidying(raw)) return;
    const asking = new AbortController();
    request = asking;
    // Words the owner has changed or deleted meanwhile are nobody's business.
    const field = await native.readField(put.tag, false).catch(() => null);
    if (request !== asking) return;
    if (field?.text !== put.after) return changedByHand(put);
    if (!put.target.tidy?.()) return forgetTidy();
    const answer = ask(raw, asking.signal);
    show(put.target, { canUndo: true, tidy: 'asking' });
    clearNote();
    const late = new Promise<string>((done) => { clearNote = world.after(TIDY_MS, () => done('')); });
    const tidy = (await Promise.race([answer.catch(() => ''), late])).trim();
    if (request !== asking) return;
    if (!tidyFits(raw, tidy) || put.after.length - raw.length + tidy.length > (put.target.max?.() ?? Infinity)) {
      forgetTidy();
      return placed(put.target, { tidy: 'failed' });
    }
    put.tidy = tidy;
    let done = tidy === raw;
    for (let tries = 0; !done && tries < HELD; tries++) {
      if (tries) await new Promise<void>((next) => { world.after(TYPING_MS, next); });
      if (request !== asking) return;
      done = await swap(put, raw, tidy, false);
    }
    if (request !== asking) return;
    request = null;
    // A syllable stayed open: the owner can put the tidy words in with a tap.
    placed(put.target, tidy === raw ? {} : { tidy: done ? 'tidy' : 'raw' });
  }

  /** The other words in the place of these. False if the box was changed or is in use. */
  async function swap(put: Put, from: string, to: string, force: boolean): Promise<boolean> {
    const { at, text, raw } = put.piece!;
    const start = at + text.indexOf(from);
    const after = await write(put.target, put.tag, { expected: put.after, start, end: start + from.length, insert: to, force });
    if (after === null) return false;
    put.after = after;
    put.piece = { at, text: text.replace(from, () => to), raw };
    return true;
  }

  function changedByHand(put: Put) {
    put.changed = true;
    if (put !== last) return;
    forgetTidy();
    placed(put.target, { note: state.rest ? 'full' : null, rest: state.rest });
  }

  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: (target: VoiceTarget) => (owner === target ? state : VOICE_IDLE),
    /** One dictation is always the one in front: while it goes on nothing is sent, saved or passed on. */
    busy: () => !!run,
    async toggle(target: VoiceTarget) {
      if (run?.target === target) return stop(run);
      if (run) pause(run.target);
      await begin(target);
    },
    /** Puts the words in although a syllable is still open. */
    insertNow() {
      if (!run?.holding) return;
      run.now = true;
      run.wake();
    },
    pause: (target: VoiceTarget) => pause(target),
    leave,
    /** A text box got the cursor. Another one than that being spoken into ends it like the button does. */
    focused(tag: number | null) {
      if (run && tag !== null && tag !== run.tag) stop(run);
    },
    /** Another app, or with `sheet` a sheet, stands in front. The one with the question for the voice does not count. */
    away(sheet = false) {
      if (run ? !run.dialog && !(sheet && run.phase === 'asking') : request) pause(owner!);
    },
    /** Its text was sent, saved, cleared or deleted. Only words that did not fit can still be copied. */
    drop,
    /**
     * Called with every new text of a box. After a change by hand there is no undo. True for spoken words that were put in
     * before the box was cleared or got another text: they are not its text, and the screen shows its own again. Anything
     * that may have been typed is taken.
     */
    typed(target: VoiceTarget, text: string): boolean {
      const own = (other: Written) => other.target === target || (!!target.box && other.target.box === target.box);
      const next = unseen.find(own);
      if (next?.after === text) {
        unseen = unseen.filter((other) => other !== next);
        next.seen = true;
        return next.stale;
      }
      // They come in the order they were made: after any other text none of them is waited for.
      if (next) unseen = unseen.filter((other) => !own(other));
      if (owner !== target) return false;
      const put = run ? run.put : last;
      if (put && !put.changed && put.after !== text) changedByHand(put);
      if (!text && run?.put) drop(target);
      return false;
    },
    /** From the tidy words to those really said, and back. */
    async other() {
      const put = last;
      if (!put?.tidy || !put.piece || (state.tidy !== 'tidy' && state.tidy !== 'raw')) return;
      const back = state.tidy === 'tidy', { raw } = put.piece;
      const done = await swap(put, back ? put.tidy : raw.trim(), back ? raw.trim() : put.tidy, true);
      if (last !== put) return;
      if (done) placed(put.target, { tidy: back ? 'raw' : 'tidy' });
      else changedByHand(put);
    },
    /** The box as it was before the last dictation. Nothing happens once anything else was changed in it. */
    async undo() {
      const put = last;
      if (!put || put.changed) return;
      forgetTidy();
      const { before, after, target } = put;
      const fits = before.length <= Math.max(after.length, target.max?.() ?? Infinity);
      const { start, end, insert } = changeBetween(after, before);
      const done = fits && await write(target, put.tag, { expected: after, start, end, insert, force: true }) !== null;
      if (last !== put) return;
      if (done) idle();
      else changedByHand(put);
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
      if (asking) close(asking, note);
      else if (!run && target) placed(target, { note });
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
