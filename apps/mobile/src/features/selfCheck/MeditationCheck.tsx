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
  /** Eight seconds of silent MP3 frames without a length header. The first frame is 32 kbps and the rest are 320 kbps,
   * so Android's own estimate, made from the first frame and the file size, is about ten times too long. */
  vbr() {
    const small = 104, large = 1044, count = 306;
    const bytes = new Uint8Array(small + large * count);
    for (let i = 0, at = 0; i <= count; i++) {
      bytes.set([0xff, 0xfb, i ? 0xe0 : 0x10, 0xc0], at); // MPEG-1 Layer III, 44.1 kHz, mono, no padding.
      at += i ? large : small;
    }
    return save('self-check.mp3', bytes);
  },
};
function save(name: string, bytes: Uint8Array) {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  file.write(bytes);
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
