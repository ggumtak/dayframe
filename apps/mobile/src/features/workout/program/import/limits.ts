import { messages } from '../copy.ts';

export const xlsxLimits = {
  file: 8 * 1024 * 1024, entries: 256, part: 8 * 1024 * 1024, expanded: 32 * 1024 * 1024,
  depth: 64, tags: 600_000, cells: 150_000, strings: 50_000, cellText: 32_767, text: 8 * 1024 * 1024,
  rows: 10_000, columns: 256, merges: 4_096, readiness: 1_500,
} as const;

export type ImportCode = keyof typeof messages;
export class WorkbookError extends Error {
  readonly code: ImportCode;
  constructor(code: ImportCode) {
    super(messages[code]);
    this.code = code;
  }
}
export function ensure(value: unknown, code: ImportCode): asserts value {
  if (!value) throw new WorkbookError(code);
}

// Use bounded slices in the foreground. No worker, listener or repeating
// timer survives completion. A picker or parser may outlive its account.
export type ImportGuard = { signal?: AbortSignal; isCurrent?: () => boolean };
export function checkCurrent(guard: ImportGuard) {
  ensure(!guard.signal?.aborted && (!guard.isCurrent || guard.isCurrent()), 'cancelled');
}
export function workSlices(guard: ImportGuard) {
  let last = Date.now();
  return async (force = false) => {
    checkCurrent(guard);
    if (force || Date.now() - last >= 6) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      checkCurrent(guard);
      last = Date.now();
    }
  };
}
export type Yield = ReturnType<typeof workSlices>;
