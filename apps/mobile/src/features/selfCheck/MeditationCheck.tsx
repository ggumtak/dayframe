import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';

import { Screen, Txt } from '@/components/ui';

import { type MeditationStep, runMeditationStep } from './meditationSteps';

// PR smoke builds only: `dayframe://self-check-drag?run=meditation-<step>`. The link names a step and nothing else.
const files = {
  /** Six seconds of quiet noise. Never a bundled sound, which may change. */
  wav() {
    const rate = 44100, frames = rate * 6;
    const view = new DataView(new ArrayBuffer(44 + frames * 2));
    const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + frames * 2, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, frames * 2, true);
    for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, (i * 7919) % 401 - 200, true);
    return save('self-check.wav', new Uint8Array(view.buffer));
  },
  /** Eight seconds from a real encoder, as the encoder leaves it: frames only. */
  plain: () => save('self-check-plain.mp3', join(Array(26).fill(tone()))),
  /** The same with a tag for its title and a frame that states its length, as most music files have. */
  mp3: () => save('self-check.mp3', tagged(26)),
  /** 43 minutes of it, about 20 MB. */
  long: () => save('self-check-long.mp3', tagged(43 * 60 * 44100 / 1152 / 12)),
  /** 43 minutes of silent AAC in an MP4 file whose index stands at its end, as phones record it. */
  m4a() {
    const silence = new Uint8Array([0x00, 0xc8, 0x00, 0x80, 0x23, 0x80]), count = Math.round(43 * 60 * 44100 / 1024);
    const word = (...values: number[]) => values.flatMap(n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255]);
    const chars = (text: string) => [...text].map(c => c.charCodeAt(0));
    const box = (name: string, ...body: number[][]) => {
      const all = body.flat();
      return [...word(all.length + 8), ...chars(name), ...all];
    };
    const zeros = (n: number) => Array<number>(n).fill(0);
    const matrix = word(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), length = count * 1024, body = count * silence.length;
    const config = [3, 25, 0, 1, 0, 4, 17, 0x40, 0x15, 0, 0, 0, ...word(64000, 64000), 5, 2, 0x12, 0x08, 6, 1, 2];
    const sound = box('mp4a', zeros(6), [0, 1], zeros(8), [0, 1, 0, 16], zeros(4), word(44100 * 65536), box('esds', word(0), config));
    const table = box('stbl', box('stsd', word(0, 1), sound), box('stts', word(0, 1, count, 1024)),
      box('stsc', word(0, 1, 1, count, 1)), box('stsz', word(0, silence.length, count)), box('stco', word(0, 1, 32)));
    const media = box('minf', box('smhd', word(0, 0)), box('dinf', box('dref', word(0, 1), box('url ', word(1)))), table);
    const track = box('trak', box('tkhd', word(7, 0, 0, 1, 0, length), zeros(8), word(0, 0x01000000), matrix, word(0, 0)),
      box('mdia', box('mdhd', word(0, 0, 0, 44100, length), [0x55, 0xc4, 0, 0]),
        box('hdlr', word(0, 0), chars('soun'), zeros(13)), media));
    const index = box('moov', box('mvhd', word(0, 0, 0, 44100, length, 0x10000, 0x01000000), zeros(8), matrix, zeros(24), word(2)), track);
    const start = [...box('ftyp', chars('M4A '), word(0), chars('M4A isom')), ...word(body + 8), ...chars('mdat')]; // 32 bytes.
    const packets = Array<Uint8Array>(count).fill(silence);
    return save('self-check.m4a', join([new Uint8Array(start), ...packets, new Uint8Array(index)]));
  },
  /** Sound whose first frame is 64 kbps and the rest 320, without a stated length. Android estimates the length from the
   * first frame and the size of the file: about five times too long. */
  vbr() {
    const first = tone().slice(0, 208);
    const rest = new Uint8Array(1044);
    rest.set(first);
    rest[2] = 0xe0; // The sound of the small frame, then filler.
    return save('self-check-vbr.mp3', join([first, ...Array<Uint8Array>(306).fill(rest)]));
  },
  /** Headers without any sound in them, all of one size. */
  silent: () => save('self-check-silent.mp3', join(Array(306).fill(header(0x90, 417)))),
  /** 24 kHz, as speech is often recorded. */
  speech() {
    const frame = header(0x84, 192);
    frame[1] = 0xf3; // MPEG-2, 64 kbps.
    return save('self-check-speech.mp3', join(Array(340).fill(frame)));
  },
  /** The same, but the first frame is small. */
  hollow: () => save('self-check-hollow.mp3', join([header(0x10, 104), ...Array(306).fill(header(0xe0, 1044))])),
};
export type CheckFiles = typeof files;
function header(rate: number, size: number) {
  const frame = new Uint8Array(size);
  frame.set([0xff, 0xfb, rate, 0xc0]); // MPEG-1 Layer III, 44.1 kHz, mono, no padding.
  return frame;
}
function tagged(times: number) {
  const count = Math.round(times), body = Array<Uint8Array>(count).fill(tone());
  const title = [...'ID3'].map(c => c.charCodeAt(0));
  const id3 = new Uint8Array([...title, 3, 0, 0, 0, 0, 0, 21, ...[...'TIT2'].map(c => c.charCodeAt(0)), 0, 0, 0, 11, 0, 0, 0,
    ...[...'Self check'].map(c => c.charCodeAt(0))]);
  const info = header(0x50, 208), view = new DataView(info.buffer);
  info.set([...'Info'].map(c => c.charCodeAt(0)), 21);
  view.setUint32(25, 3); view.setUint32(29, count * 12); view.setUint32(33, 208 + count * 12 * 208);
  return join([id3, info, ...body]);
}
function join(parts: Uint8Array[]) {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}
/** The first twelve frames of two sine waves made for this test: 64 kbps, 44.1 kHz, mono. They need nothing before them,
 * so they can be repeated. */
const tone = () => Uint8Array.from(atob(TONE), c => c.charCodeAt(0));
const TONE = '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';
function save(name: string, bytes: Uint8Array) {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  file.writeSync(bytes); // `write` returns before the file has its bytes, and an import then finds it empty.
  return file.contentUri;
}

export function MeditationCheck({ step }: { step: MeditationStep }) {
  const [line, setLine] = useState(step + ' running');
  useEffect(() => {
    void runMeditationStep(step, files).then(result => {
      console.log('DAYFRAME_SELF_CHECK_MEDITATION ' + result);
      setLine(result);
    });
  }, [step]);
  return <Screen><Txt>{line}</Txt></Screen>;
}
