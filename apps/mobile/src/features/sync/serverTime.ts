// The server's clock, from the last answer it gave. A phone's own clock can be days off, so nothing is removed for good by it.
let latest: number | undefined;

export function heardServerTime(date: string | null | undefined) {
  const at = date ? Date.parse(date) : NaN;
  if (at > (latest ?? 0)) latest = at;
}
/** Never later than now. Undefined until the server has answered since the app started. */
export const lastServerTime = () => latest;
