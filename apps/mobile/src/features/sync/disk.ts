import AsyncStorage from '@react-native-async-storage/async-storage';

// Android's CursorWindow cannot return an individual SQLite row larger than about 2 MB.
// A diary assembled from two devices can exceed that even when both originals were readable.
const chunkSize = 180_000;
const marker = '~dayframe-record-parts:';
const counts = new Map<string, number>();
const partKey = (key: string, index: number) => 'record-parts/' + key + '/' + index;
function count(raw: string | null): number {
  if (!raw?.startsWith(marker)) return 0;
  const parsed = Number(raw.slice(marker.length));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

/** The disk answered, but parts of the text are gone for good. */
const incomplete = () => Object.assign(new Error('Incomplete local record'), { name: 'IncompleteRecord' });

// `damaged` hears of each key whose parts are incomplete, with what is left of its text. Such a key reads as
// null, which a caller that syncs must not take for a cleared record.
async function multiGet(keys: readonly string[], strict = false, damaged?: Map<string, string>): Promise<[string, string | null][]> {
  const rows = await AsyncStorage.multiGet(keys);
  const parts: string[] = [];
  let available: number | undefined;
  for (const [key, raw] of rows) {
    const size = count(raw);
    // A corrupt part counter must not allocate an unbounded list before
    // a strict reader gets a chance to reject the page. Only enumerate
    // keys for unusually large chunks and never impose a new file limit.
    if (strict && size > 32) {
      available ??= (await AsyncStorage.getAllKeys()).length;
      if (size > available) throw incomplete();
    }
    counts.set(key, size);
    for (let i = 0; i < size; i++) parts.push(partKey(key,i));
  }
  const values = new Map(parts.length ? await AsyncStorage.multiGet(parts) : []);
  return rows.map(([key,raw]) => {
    const size = count(raw);
    if (!size) return [key,raw];
    const text: string[] = [];
    for (let i = 0; i < size; i++) {
      const part = values.get(partKey(key,i));
      if (part == null) {
        if (strict) throw incomplete();
        console.warn(`[recordDisk] Missing record part ${i}/${size} for ${key}; falling back to empty.`);
        damaged?.set(key, Array.from({ length: size }, (_, j) => values.get(partKey(key,j)) ?? '').join(''));
        return [key, null];
      }
      text.push(part);
    }
    return [key,text.join('')];
  });
}
async function multiSet(rows: [string,string][]) {
  const writes: [string,string][] = [];
  const removed: string[] = [];
  const next = new Map<string,number>();
  for (const [key,raw] of rows) {
    let size = 0;
    if (raw.length > chunkSize) {
      for (let start = 0; start < raw.length;) {
        let end = Math.min(start + chunkSize, raw.length);
        const last = raw.charCodeAt(end-1);
        if (end < raw.length && last >= 0xd800 && last <= 0xdbff) end--;
        writes.push([partKey(key,size++),raw.slice(start,end)]);
        start = end;
      }
    }
    writes.push([key, size ? marker + size : raw]);
    next.set(key,size);
    for (let i = size; i < (counts.get(key) ?? 0); i++) removed.push(partKey(key,i));
  }
  await AsyncStorage.multiSet(writes);
  next.forEach((size,key) => counts.set(key,size));
  if (removed.length) await AsyncStorage.multiRemove(removed);
}
async function multiRemove(keys: readonly string[]) {
  const removed = [...keys];
  for (const key of keys) {
    for (let i = 0; i < (counts.get(key) ?? 0); i++) removed.push(partKey(key,i));
    counts.delete(key);
  }
  await AsyncStorage.multiRemove(removed);
}

export const recordDisk = {
  multiGet, multiSet, multiRemove,
  getAllKeys: () => AsyncStorage.getAllKeys(),
  getStrict: async (key: string) => (await multiGet([key], true))[0][1],
  getItem: async (key: string) => (await multiGet([key]))[0][1],
  setItem: (key: string, raw: string) => multiSet([[key,raw]]),
  removeItem: (key: string) => multiRemove([key]),
};
