import { Txt } from '@/components/ui';

import { tooLong } from './copy';
import { MAX_INSIGHT_CHARS } from './model';

/** The length when a text is over what an entry holds, 0 when it fits. The box itself never cuts it. */
export function overLength(text: string): number {
  const { length } = text.trim();
  return length > MAX_INSIGHT_CHARS ? length : 0;
}

/** Under a box whose text is over that: saving waits until it is shorter. */
export function TooLong({ length }: { length: number }) {
  return length ? <Txt variant="small" tone="danger" accessibilityLiveRegion="polite">{tooLong(length, MAX_INSIGHT_CHARS)}</Txt> : null;
}
