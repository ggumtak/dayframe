/**
 * What follows a create, e.g. putting a new tag on the tasks it was made for. The callback of `mutate` goes with the screen
 * that asked; this runs whenever the write lands, offline or slow, unless another account is signed in by then. A refusal
 * is told by the mutation cache, as for every write.
 */
export function afterWrite<T>(write: Promise<T>, account: () => string | null, next: (made: T) => void): void {
  const owner = account();
  void write.then((made) => { if (account() === owner) next(made); }, () => {});
}
