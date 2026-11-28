// Failure kinds for the Dayframe API, kept free of React Native so the retry rules can be tested with node:test.

/** An HTTP failure from the Dayframe API, carrying the stable error `code` from the contract. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: string[];

  constructor(status: number, code: string, message: string, fields?: string[]) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** True when the server answered and a retry cannot change that answer. */
export function isPermanentFailure(error: unknown): boolean {
  return error instanceof ApiFailure && error.status >= 400 && error.status < 500 && error.status !== 429;
}

/** True when no answer arrived at all (offline, timed out): the write is still valid and should wait for the network. */
export function isUnreachable(error: unknown): boolean {
  return !(error instanceof ApiFailure);
}

/**
 * Whether a queued write should be tried again. Only an answer that no retry can change drops it. A rejected
 * session (401) is not one: the write waits until the owner signs in again, while the read that got the same 401
 * signs the app out.
 */
export function shouldRetryWrite(error: unknown): boolean {
  if (error instanceof ApiFailure && error.status === 401) return true;
  return !isPermanentFailure(error);
}

/** True when the server rejected only the named input field (an older server that does not know it yet). */
export function rejectsField(error: unknown, field: string): boolean {
  return error instanceof ApiFailure && error.code === 'INVALID_INPUT'
    && (error.fields ?? []).some((issue) => issue.includes(field));
}
