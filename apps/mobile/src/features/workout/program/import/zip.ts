import { Inflate } from 'fflate';
import { ensure, WorkbookError, xlsxLimits as limit, type Yield } from './limits.ts';

// Read the central directory first, including unused parts in the budget.
// Never call unzipSync on an untrusted archive or extract anything to disk.
type Part = { start: number; length: number; size: number; crc: number; stored: boolean };
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n >>> 1 ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function directory(bytes: Uint8Array) {
  ensure(bytes.length <= limit.file, 'size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const nameAt = (at: number, size: number) => decoder.decode(bytes.subarray(at, at + size));
  let end = bytes.length - 22;
  const lower = Math.max(0, end - 65535);
  while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  ensure(end >= lower && !u16(end + 4) && !u16(end + 6), 'zip');
  const count = u16(end + 10), offset = u32(end + 16);
  ensure(count && count === u16(end + 8) && offset + u32(end + 12) === end, 'zip');
  ensure(count <= limit.entries, 'limit');

  const entries = new Map<string, Part>();
  const ranges: [number, number][] = [];
  let pos = offset, total = 0;
  for (let i = 0; i < count; i++) {
    ensure(pos + 46 <= end && u32(pos) === 0x02014b50 && !u16(pos + 34), 'zip');
    const flags = u16(pos + 8), method = u16(pos + 10), crc = u32(pos + 16);
    const length = u32(pos + 20), size = u32(pos + 24), nameSize = u16(pos + 28), local = u32(pos + 42);
    ensure((flags & ~0x080e) === 0 && (method === 8 || method === 0) && length !== 0xffffffff, 'zip');
    ensure(nameSize && nameSize <= 512 && size <= limit.part && (total += size) <= limit.expanded, 'limit');
    const name = nameAt(pos + 46, nameSize);
    const path = name.endsWith('/') ? name.slice(0, -1) : name;
    ensure(!/[\\:\0]/.test(name) && path.split('/').every(p => p && p !== '.' && p !== '..') && !entries.has(name), 'zip');
    pos += 46 + nameSize + u16(pos + 30) + u16(pos + 32);
    ensure(pos <= end && local + 30 <= offset && u32(local) === 0x04034b50, 'zip');
    // Some streaming writers set bit 3 only in the local header.
    const localFlags = u16(local + 6);
    ensure((localFlags === flags || localFlags === (flags | 8)) &&
      u16(local + 8) === method && u16(local + 26) === nameSize && nameAt(local + 30, nameSize) === name, 'zip');
    const start = local + 30 + nameSize + u16(local + 28);
    ensure(start + length <= offset && (method !== 0 || size === length), 'zip');
    let last = start + length;
    if (localFlags & 8) {
      // Streaming writers put the actual sizes after the compressed data.
      if (u32(last) === 0x08074b50) last += 4;
      ensure(last + 12 <= offset && u32(last) === crc && u32(last + 4) === length && u32(last + 8) === size, 'zip');
      last += 12;
    } else {
      ensure(u32(local + 14) === crc && u32(local + 18) === length && u32(local + 22) === size, 'zip');
    }
    ranges.push([local, last]);
    entries.set(name, { start, length, size, crc, stored: method === 0 });
  }
  ensure(pos === end, 'zip');
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) ensure(ranges[i - 1][1] <= ranges[i][0], 'zip');
  return entries;
}

async function unpack(bytes: Uint8Array, part: Part, pause: Yield) {
  const { start, length, size, stored } = part;
  const data = bytes.subarray(start, start + length);
  const out = stored ? data : new Uint8Array(size);
  if (!stored) {
    let emitted = 0;
    // Bound each synchronous inflate even for a forged uncompressed size.
    // The streaming API emits the real bytes instead of truncating at "size".
    const inflate = new Inflate(chunk => {
      ensure(emitted + chunk.length <= size, 'limit');
      out.set(chunk, emitted);
      emitted += chunk.length;
    });
    ensure(length > 0, 'zip');
    for (let at = 0; at < length; at += 512) {
      const end = Math.min(at + 512, length);
      inflate.push(data.subarray(at, end), end === length);
      ensure(emitted !== size || length - end <= 512, 'zip');
      await pause();
    }
    ensure(emitted === size, 'zip');
  }
  let crc = -1;
  for (let start = 0; start < out.length; start += 16384) {
    const end = Math.min(start + 16384, out.length);
    for (let i = start; i < end; i++) crc = crc >>> 8 ^ table[(crc ^ out[i]) & 255];
    await pause();
  }
  ensure((crc ^ -1) >>> 0 === part.crc, 'zip');
  return out;
}

export function openZip(bytes: Uint8Array, pause: Yield) {
  try {
    const entries = directory(bytes);
    return {
      has: (name: string) => entries.has(name),
      async read(name: string) {
        const part = entries.get(name);
        ensure(part, 'zip');
        entries.delete(name); // No repeated expansion via aliased relationships.
        try { return await unpack(bytes, part, pause); }
        catch (error) { throw error instanceof WorkbookError ? error : new WorkbookError('zip'); }
      },
    };
  } catch (error) { throw error instanceof WorkbookError ? error : new WorkbookError('zip'); }
}
export type WorkbookZip = ReturnType<typeof openZip>;
