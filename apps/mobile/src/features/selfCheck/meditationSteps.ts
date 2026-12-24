import { reconcile } from '../meditation/settlement';
import { defaults, sounds } from '../meditation/state';
import { attach, audio, command, detachMeditation, invoke, reserve, snapshot } from '../meditation/transport';

// The meditation part of the emulator smoke test, one step per link, in the order the app itself uses the module.
// It runs the app's own transport and receipt code against the real module with a made-up owner: no account is read,
// nothing is sent, and the journal it writes belongs to nobody. The last step erases it.
export const OWNER = '00000000-0000-4000-8000-0000005e1fc4';
const LONG = '4d454400-0000-8000-8000-0000005e1fc4';
const SHORT = '4d454401-0000-8000-8000-0000005e1fc4';
const LOCAL = '4d454402-0000-8000-8000-0000005e1fc4';
const TIMELINE = '4d454403-0000-8000-8000-0000005e1fc4';
// The player answers a repeated command with its first reply, so every session needs an ID of its own.
let session = 0;
const fresh = () => '4d4544' + (16 + ++session).toString(16) + '-' + Date.now().toString(16).slice(-4) + '-8000-8000-0000005e1fc4';

type Files = Record<'wav' | 'plain' | 'mp3' | 'long' | 'm4a' | 'vbr' | 'speech' | 'silent' | 'hollow', () => string>;
type Report = Record<string, unknown>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const read = () => invoke(OWNER, 'snapshot');
function expect(ok: unknown, what: string, seen?: unknown): asserts ok {
  if (!ok) throw new Error(what + (seen === undefined ? '' : ' ' + JSON.stringify(seen)));
}
async function refused(job: Promise<unknown>, what: string) {
  const reason = await job.then(() => undefined, (error: { code?: string; message?: string }) => error.code ?? error.message ?? 'error');
  expect(reason, what + ' was accepted');
}

async function start(id: string, durationMinutes: number, extra: Partial<typeof defaults> = {}) {
  const source = snapshot()?.local || extra.soundId || defaults.soundId;
  const settings = { ...defaults, durationMinutes, intervalBellMinutes: 0, fadeAfterMinutes: 0, ...extra };
  const spec = { settings, revision: 0, zone: 'UTC', hour: 0, date: new Date().toISOString().slice(0, 10), target: null };
  const { live } = await reserve(OWNER, token => invoke(OWNER, 'start', { token, id, command: id, spec, source }));
  expect(live?.id === id && live.phase === 'playing' && live.total === durationMinutes * 60000, 'did not start', live);
}
// The player pauses itself when the output position falls about a second behind this clock. So minutes that keep
// growing while it still says 'playing' mean that the audio position really moved.
async function advances(ms = 5000) {
  const before = (await read()).live, from = performance.now();
  expect(before?.phase === 'playing', 'is not playing', before);
  await sleep(ms);
  const after = (await read()).live, waited = performance.now() - from;
  expect(after?.phase === 'playing', 'the audio position stopped: the player paused itself', after);
  const grown = after.active - before.active;
  expect(Math.abs(grown - waited) < 1000, 'the minutes do not match the clock', { grown, waited });
  return { grown, active: after.active };
}
function live() {
  const value = snapshot()?.live;
  expect(value, 'nothing is playing or paused');
  return value;
}
/** Reads the finished sessions and clears them with the app's own receipt code. The insert stays in memory. */
async function settle(id: string, outcome: string) {
  const list = await audio.pending(OWNER);
  expect(list.length === 1, 'expected one record', list);
  const [receipt] = list;
  expect(receipt.id === id && receipt.outcome === outcome && receipt.owner === OWNER, 'wrong record', receipt);
  expect(receipt.finished >= receipt.started + receipt.active, 'the record ends before its minutes', receipt);
  const rows: string[] = [];
  await reconcile(receipt, {
    current: () => true,
    checkpoint: async (key, step, patch) => { await invoke(OWNER, 'checkpoint', { id: key, step, patch }); },
    insert: async row => { rows.push(row.id); },
    read: async () => undefined, missing: async () => false, refresh: async () => {},
    apply: async () => { throw new Error('A self-check must never complete an item'); },
    ack: async key => { await invoke(OWNER, 'ack', { id: key }); },
  });
  expect(rows.length === 1 && rows[0] === id && (await audio.pending(OWNER)).length === 0, 'the record was not cleared', rows);
  return receipt;
}

const steps = {
  async start() {
    const opened = await attach(OWNER);
    expect(!opened.live && !opened.pending && !opened.interrupted, 'the journal is not empty', opened);
    for (const source of sounds) { // Every sound of the app opens and plays.
      await invoke(OWNER, 'preview', { source, spec: { settings: defaults } });
      await sleep(1000);
      await audio.stopPreview();
    }
    await start(LONG, 3);
    await refused(reserve(OWNER, async () => {}), 'a second timer'); // As the other focus timers ask.
    return advances();
  },
  async pause() {
    const before = live();
    const paused = (await command(before, 'pause')).live;
    expect(paused?.phase === 'paused' && paused.reason === 'user', 'did not pause', paused);
    await sleep(3000);
    const later = (await read()).live;
    expect(later?.phase === 'paused' && later.active === paused.active, 'the minutes grew while paused', later);
    await refused(invoke(OWNER, 'resume', { id: before.id, generation: before.generation }), 'an outdated command');
    return { active: later.active };
  },
  async resume() {
    await read();
    const total = live().total;
    const value = (await command(live(), 'resume')).live;
    expect(value?.phase === 'playing', 'did not resume', value);
    await command(live(), 'extend');
    await command(live(), 'levels', { bed: 0.4, bell: 0.5 });
    expect(live().total === total + 300000 && live().bed === 0.4, 'the changes were not kept', live());
    return advances();
  },
  /** The process was killed after more than a minute of playing. */
  async recover() {
    const opened = await attach(OWNER);
    expect(!opened.live && opened.interrupted && opened.rescued === 'none' && opened.pending === 1, 'the minutes were not kept', opened);
    const { active } = await settle(LONG, 'save');
    expect(active >= 60000 && active < 480000, 'wrong minutes', { active });
    const cleared = await invoke(OWNER, 'clearNotice');
    expect(!cleared.interrupted && !cleared.rescued && !cleared.pending, 'the notice stayed', cleared);
    return { active };
  },
  /** Killed and opened once more. */
  async empty() {
    const opened = await attach(OWNER);
    expect(!opened.live && !opened.pending && !opened.interrupted, 'a record came back', opened);
    return {};
  },
  async natural() {
    await attach(OWNER);
    let events = 0;
    const subscription = audio.subscribe(() => { events++; });
    try {
      await start(SHORT, 1);
      const limit = performance.now() + 75000;
      while ((await read()).live) {
        expect(live().phase === 'playing', 'the player paused itself', live());
        expect(performance.now() < limit, 'did not end', live());
        await sleep(1000);
      }
    } finally { subscription?.remove(); }
    const { active, total, elapsed = 0, clockChanged } = await settle(SHORT, 'natural');
    expect(active === 60000 && total === 60000 && elapsed >= active, 'wrong minutes', { active, total, elapsed, clockChanged });
    expect(events > 0, 'the app was not told');
    return { active, elapsed, events };
  },
  /** Fades from minute 1 to 3, then only a bell each minute. The script turns the screen off and reads the player's log.
   * The singing bowl repeats after 134 seconds, before the silence. A steady tone would show a bad join best. */
  async timeline() {
    await attach(OWNER);
    await start(TIMELINE, 5, { fadeAfterMinutes: 1, intervalBellMinutes: 1, soundId: 'amb_drone' });
    return {};
  },
  /** It ended by itself with the screen off, and in the meantime told nobody that something was wrong. */
  async finished() {
    const opened = await attach(OWNER);
    expect(!opened.live && !opened.interrupted, 'did not end by itself', opened);
    const { active, elapsed } = await settle(TIMELINE, 'natural');
    expect(active === 300000, 'wrong minutes', { active });
    return { active, elapsed };
  },
  /** The library, with a file made here: import, loop, rename, choose, delete. */
  async import(files: Files) {
    await attach(OWNER);
    await refused(invoke(OWNER, 'import', { name: 'broken', uri: 'content://com.ggumtak.dayframe.missing/x' }), 'a missing file');
    await invoke(OWNER, 'cancelImport');
    return playFile(files.wav());
  },
  /** Only imports. Android must take the ordinary files. What it says about the odd ones is in the report. */
  async formats(files: Files) {
    await attach(OWNER);
    const seen: Record<string, string> = {};
    for (const kind of ['plain', 'mp3', 'vbr', 'speech', 'silent', 'hollow'] as const) {
      seen[kind] = await invoke(OWNER, 'import', { name: kind, uri: files[kind]() }).then(
        async ({ local }) => { await invoke(OWNER, 'delete', { id: local }); return 'ok'; },
        (error: { code?: string }) => error.code ?? 'error');
    }
    expect(seen.plain === 'ok' && seen.mp3 === 'ok' && seen.speech === 'ok', 'an ordinary MP3 was refused', seen);
    return seen;
  },
  /** One import after another: none of these good files may be refused, not even once. */
  async many(files: Files) {
    await attach(OWNER);
    const uris = [files.wav(), files.mp3(), files.plain(), files.vbr()], failed: string[] = [];
    let i = 0;
    for (const from = performance.now(); i < 80 && performance.now() - from < 70000; i++) {
      const code = await invoke(OWNER, 'import', { name: 'many', uri: uris[i % uris.length] }).then(
        async ({ local }) => { await invoke(OWNER, 'delete', { id: local }); }, (error: { code?: string }) => error.code ?? 'error');
      if (code) failed.push(i + ' ' + code);
    }
    expect(!failed.length, 'good files were refused', failed);
    return { imports: i };
  },
  async mp3(files: Files) {
    await attach(OWNER);
    return playFile(files.mp3());
  },
  /** 43 minutes: only the first 40 are kept, and they play. */
  long: (files: Files) => playLong(files.long()),
  m4a: (files: Files) => playLong(files.m4a()),
  /** An MP3 that claims to be five times longer than it is. */
  async vbr(files: Files) {
    await attach(OWNER);
    return playFile(files.vbr());
  },
  /** Left playing while the script presses the notification's buttons. */
  async shade() {
    await attach(OWNER);
    await start(LOCAL, 3);
    return {};
  },
  async erase() {
    await attach(OWNER);
    await detachMeditation(OWNER, true);
    const opened = await attach(OWNER);
    expect(!opened.live && !opened.pending && !Object.keys(opened.tracks).length, 'something was left', opened);
    await detachMeditation(OWNER, true);
    return {};
  },
};
async function playLong(uri: string) {
  await attach(OWNER);
  const from = performance.now();
  const { local, trimmed } = await invoke(OWNER, 'import', { name: 'long', uri });
  const took = Math.round(performance.now() - from);
  expect(trimmed && snapshot()?.importing === undefined, 'was not shortened', { trimmed });
  await start(fresh(), 45);
  const seen = await advances();
  await command(live(), 'stop', { outcome: 'cancel' });
  await invoke(OWNER, 'delete', { id: local });
  return { took, ...seen };
}
async function playFile(uri: string) {
  const { tracks, local, trimmed } = await invoke(OWNER, 'import', { name: 'self-check', uri });
  expect(local && tracks[local] === 'self-check' && !trimmed, 'the file was not imported whole', { tracks, trimmed });
  await start(fresh(), 1);
  const result = await advances(11000); // Past the end of the file, so that it repeats.
  await command(live(), 'stop', { outcome: 'cancel' });
  expect((await invoke(OWNER, 'rename', { id: local, name: 'renamed' })).tracks[local] === 'renamed', 'was not renamed');
  await invoke(OWNER, 'select', { id: '' });
  const left = await invoke(OWNER, 'delete', { id: local });
  expect(!Object.keys(left.tracks).length && !left.local && !left.pending && !left.live, 'something was left', left);
  return result;
}

export type MeditationStep = keyof typeof steps;
export const isMeditationStep = (name: string): name is MeditationStep => Object.hasOwn(steps, name);
/** Always ends with one line. A module that never answers is a failure, not silence. */
export async function runMeditationStep(name: MeditationStep, files: Files): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in time')), 100000); });
    const seen: Report = await Promise.race([steps[name](files), late]);
    return name + ' ok ' + JSON.stringify(seen);
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    return name + ' fail ' + [code, message].filter(Boolean).join(' ');
  } finally { clearTimeout(timer); }
}
