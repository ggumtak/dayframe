/**
 * Plain `showToast` calls that may stay without a reason (`ToastReason` in toast.ts), per file. `toastRule.test.ts`
 * lets a count go down, never up. Every call has its reason by now, so this stays empty: a new plain toast says `why`,
 * and one that only repeats the screen is left out (`say` in say.ts tells a screen reader).
 */
export const UNEXPLAINED_TOASTS: Readonly<Record<string, number>> = {};
