import { feedbackLength, feedbackLimit, invalidFeedbackUnit } from '../../../../../packages/shared/scheduleFeedback.ts';

const SAVE_DELAY = 300;
const invalidUnits = new RegExp(invalidFeedbackUnit.source, 'gu');

/**
 * The draft of one day's feedback. Same pace as the weekly memo: saved 300 ms after the last key, and at once when the
 * writer leaves. It never changes the text under the cursor, and every save names the text it was written over, so
 * anything that arrived unseen is kept as a copy.
 */
export function feedbackEditor({ stored, save }: { stored: () => string; save: (text: string, expected: string) => boolean }) {
  let text = stored();
  let base = text;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty || feedbackLength(text) > feedbackLimit) return;
    // Text that arrived unseen can match what was typed. The next save still has to treat it as unseen.
    const current = stored();
    const unseen = current !== base && current === text;
    if (!save(text, base)) return;
    dirty = false;
    if (!unseen) base = text;
  };
  return {
    flush,
    text: () => text,
    type(next: string) {
      text = next.replace(invalidUnits, '');
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DELAY);
    },
    /** The stored text to show now, or undefined while nothing changes or a draft is still open. */
    receive(focused: boolean) {
      const current = stored();
      if (focused || dirty) return;
      base = current;
      if (current === text) return;
      text = current;
      return text;
    },
  };
}
