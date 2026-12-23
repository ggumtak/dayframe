/**
 * The account an access token was issued to, read from the token itself. Only used to notice that the account changed
 * between two tries of one request; the server verifies the token. Undefined when it cannot be read.
 */
export function tokenOwner(token: string): string | undefined {
  try {
    const { sub } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown };
    return typeof sub === 'string' ? sub : undefined;
  } catch {
    return undefined;
  }
}
