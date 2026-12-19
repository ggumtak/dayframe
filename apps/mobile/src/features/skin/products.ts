import { plan, type Routine, stepsOf } from './state.ts';

// v1 stores free text. Only split unambiguous instructions, never guess from
// punctuation in a product name, strength or SPF. The editor uses the original.
export function productLabel(text: string) {
  const first = text.trim().split(/\r?\n/, 1)[0];
  return first.split(/\s*(?:사용법|바르는 법|사용 방법|how to use)\s*[:：]/i, 1)[0].trim() || first;
}

export function products(doc: Routine, day: number, half: number, exercise: boolean) {
  return plan(doc, day, half, exercise).groups.map(({ label, blocks }) => ({
    label,
    steps: stepsOf(blocks).map(step => ({ id: step.id, text: productLabel(step.text) })),
  }));
}
