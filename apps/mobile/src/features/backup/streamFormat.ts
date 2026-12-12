import { BACKUP_FORMAT, type BackupFile, type BackupServerData, parseBackup, validateBackup } from './format.ts';

// v2: UTF-8 JSON Lines, LF terminated. A metadata line, zero or more rows, then the
// count and CRC-32 of all preceding lines (including LF). Detects damage, not authorship.
export const BLOCK_SIZE = 64 * 1024;
const PART_SIZE = 8192;
const MAX_FILE = 128 * 1024 * 1024;
const MAX_LEGACY = 16 * 1024 * 1024;
const MAX_VALUE = 16 * 1024 * 1024;
const MAX_LINES = 250_000;
const PREFIX = '{"encoding":"jsonl",';

function check(valid: unknown, reason = 'not-backup'): asserts valid {
  if (!valid) throw new Error(reason);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function update(crc: number, bytes: Uint8Array): number {
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return crc;
}

// Split a large device value (e.g. the diary) BEFORE escaping it. The same
// continuation lines can carry a single exceptionally long server row.
function* split(value: string, key?: string): Generator<string> {
  check(value.length <= MAX_VALUE, 'too-large');
  let start = 0;
  while (value.length - start > PART_SIZE) {
    let end = start + PART_SIZE;
    const last = value.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
    yield JSON.stringify(['part', value.slice(start, end)]);
    start = end;
  }
  const rest = value.slice(start);
  if (key !== undefined) yield JSON.stringify(['device', key, rest]);
  else yield start ? JSON.stringify(['row', rest]) : rest;
}

function* lines(backup: BackupFile): Generator<string> {
  const { format, version, app, exported_at, owner, partial, server, bucket, deletedIds, device } = backup;
  check(version === 2 && format === BACKUP_FORMAT);
  yield JSON.stringify({ encoding: 'jsonl', format, version, exported_at, app, owner, partial });
  yield* split(JSON.stringify(['profile', server.profile]));
  for (const name of collections) {
    for (const row of server[name]) yield* split(JSON.stringify([name, row]));
  }
  for (const row of bucket) yield* split(JSON.stringify(['bucket', row]));
  for (const id of deletedIds) yield* split(JSON.stringify(['deletedIds', id]));
  for (const [key, raw] of Object.entries(device)) yield* split(raw, key);
}

const collections = [
  'projects', 'sections', 'tags', 'tasks', 'task_tags', 'task_completions', 'habits', 'habit_logs', 'focus_sessions',
] as const satisfies readonly (keyof Omit<BackupServerData, 'profile'>)[];

/** Batches many small rows per native call. No whole-file JSON or UTF-8 copy. */
export function* encodeBackup(backup: BackupFile): Generator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  let block = new Uint8Array(BLOCK_SIZE);
  let used = 0;
  let total = 0;
  let count = 0;
  let crc = -1;
  for (const line of lines(backup)) {
    const bytes = encoder.encode(line + '\n');
    total += bytes.length;
    check(bytes.length <= BLOCK_SIZE && total <= MAX_FILE && ++count <= MAX_LINES, 'too-large');
    crc = update(crc, bytes);
    if (used + bytes.length > BLOCK_SIZE) {
      yield block.slice(0, used);
      block = new Uint8Array(BLOCK_SIZE);
      used = 0;
    }
    block.set(bytes, used);
    used += bytes.length;
  }
  const footer = encoder.encode(JSON.stringify(['end', count, ~crc >>> 0]) + '\n');
  check(total + footer.length <= MAX_FILE, 'too-large');
  if (used) yield block.slice(0, used);
  yield footer;
}

type Read = () => Promise<Uint8Array>;

async function legacy(first: Uint8Array, read: Read): Promise<BackupFile> {
  // A generic file picker can return any binary (including an install APK).
  // Don't read the rest of an obviously non-JSON document.
  const prefix = new TextDecoder().decode(first.subarray(0, PREFIX.length)).trimStart();
  check(first.length && (!prefix || prefix.startsWith('{')), 'not-json');
  // Only the old monolithic JSON needs contiguous storage. Bound it even when
  // the Android provider does not report the selected file's size.
  const parts = [];
  let size = 0;
  for (let bytes = first; bytes.length; bytes = await read()) {
    size += bytes.length;
    check(size <= MAX_LEGACY, 'too-large');
    parts.push(bytes);
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const bytes of parts) {
    joined.set(bytes, offset);
    offset += bytes.length;
  }
  const result = parseBackup(new TextDecoder('utf-8', { fatal: true }).decode(joined));
  if (!result.ok) throw new Error(result.reason);
  check(result.backup.version === 1);
  return result.backup;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('not-json');
  }
}

/** Nothing is handed to preview/restore until a complete, validated EOF. */
export async function decodeBackup(read: Read): Promise<BackupFile> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let chunk = await read();
  // Short reads are legal, including in the middle of the ASCII format marker.
  while (chunk.length > 0 && chunk.length < PREFIX.length) {
    const more = await read();
    if (!more.length) break;
    const next = new Uint8Array(chunk.length + more.length);
    next.set(chunk);
    next.set(more, chunk.length);
    chunk = next;
  }
  if (chunk.length < PREFIX.length || !chunk.subarray(0, PREFIX.length).every((b, i) => b === PREFIX.charCodeAt(i))) {
    return legacy(chunk, read);
  }

  let header: object | undefined;
  const server: Record<string, unknown> = Object.fromEntries(collections.map(name => [name, []]));
  const bucket: unknown[] = [];
  const deletedIds: unknown[] = [];
  const device: Record<string, string> = Object.create(null);
  const parts: string[] = [];
  let hasProfile = false;
  let done = false;
  let count = 0;
  let crc = -1;
  let total = 0;
  let used = 0;
  const line = new Uint8Array(BLOCK_SIZE);

  for (; chunk.length; chunk = await read()) {
    total += chunk.length;
    check(total <= MAX_FILE, 'too-large');
    for (let start = 0; start < chunk.length;) {
      check(!done);
      const lf = chunk.indexOf(10, start);
      const end = lf === -1 ? chunk.length : lf + 1;
      check(used + end - start <= BLOCK_SIZE, 'too-large');
      line.set(chunk.subarray(start, end), used);
      used += end - start;
      start = end;
      if (lf === -1) break;
      // LF is never part of a multibyte sequence. Decode complete lines only.
      const bytes = line.subarray(0, used);
      used = 0;
      let row = parse(decoder.decode(bytes));
      if (Array.isArray(row) && row[0] === 'end') {
        check(!parts.length && row.length === 3 && row[1] === count && row[2] === (~crc >>> 0));
        done = true;
        continue;
      }
      check(++count <= MAX_LINES, 'too-large');
      crc = update(crc, bytes);
      if (!header) {
        check(row && typeof row === 'object' && 'format' in row && row.format === BACKUP_FORMAT && 'version' in row);
        check(row.version === 2, typeof row.version === 'number' && row.version > 2 ? 'newer-version' : 'not-backup');
        header = row;
        continue;
      }
      check(Array.isArray(row));
      if (row[0] === 'part') {
        check(row.length === 2 && typeof row[1] === 'string' && row[1].length >= PART_SIZE - 1 && row[1].length <= PART_SIZE);
        parts.push(row[1]);
        check(parts.length * (PART_SIZE - 1) <= MAX_VALUE, 'too-large');
        continue;
      }
      if (row[0] === 'device' || row[0] === 'row') {
        const isDevice = row[0] === 'device';
        const tail = row[isDevice ? 2 : 1];
        check(row.length === (isDevice ? 3 : 2) && typeof tail === 'string' && tail.length <= PART_SIZE);
        parts.push(tail);
        const raw = parts.join('');
        parts.length = 0;
        check(raw.length <= MAX_VALUE, 'too-large');
        if (isDevice) {
          const key = row[1];
          check(typeof key === 'string' && !Object.hasOwn(device, key));
          device[key] = raw;
          continue;
        }
        row = parse(raw);
      }
      check(!parts.length && Array.isArray(row) && row.length === 2 && typeof row[0] === 'string');
      const [key, value] = row;
      if (key === 'profile') {
        check(!hasProfile);
        hasProfile = true;
        server.profile = value;
      } else if (key === 'bucket') bucket.push(value);
      else if (key === 'deletedIds') deletedIds.push(value);
      else {
        check(Object.hasOwn(server, key) && Array.isArray(server[key]));
        server[key].push(value);
      }
    }
  }
  check(done && header && hasProfile && !used);
  const result = validateBackup({ ...header, server, device, bucket, deletedIds });
  if (!result.ok) throw new Error(result.reason);
  return result.backup;
}
