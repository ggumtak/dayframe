// Makes assets/fonts/DayframeMyeongjo.ttf: the light weight of Noto Serif KR (SIL Open Font License 1.1) with all
// modern Hangul, Latin, digits and punctuation, as one plain TrueType file. Windows 11 ships the variable font.
//
//   node scripts/font/myeongjo.mjs [C:/Windows/Fonts/NotoSerifKR-VF.ttf]
//
// The result carries its own name: "Noto" is a trademark and "Source" (Adobe's original) a Reserved Font Name.
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEIGHT = 300;
const FAMILY = 'Dayframe Myeongjo';
const FILE = 'DayframeMyeongjo';
const source = process.argv[2] ?? 'C:/Windows/Fonts/NotoSerifKR-VF.ttf';
const out = join(dirname(fileURLToPath(import.meta.url)), '../../assets/fonts', FILE + '.ttf');

const wanted = [[0x20, 0x7e], [0xa0, 0xff], [0x3130, 0x318e], [0xac00, 0xd7a3]].flatMap(([from, to]) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i));
wanted.push(...[...'‐‑–—―‘’“”•‥…‰′″‹›※₩€™←↑→↓−≤≥≠∞■□▲△▼▽◆◇○◎●★☆♡♥♪、。〈〉《》「」『』【】〔〕〜・！％（），．：；？～￦'].map(c => c.codePointAt(0)));

const file = readFileSync(source);
const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
const u16 = at => view.getUint16(at), i16 = at => view.getInt16(at), u32 = at => view.getUint32(at);
const tables = {};
for (let i = 0; i < u16(4); i++) {
  const at = 12 + 16 * i;
  tables[file.toString('latin1', at, at + 4)] = { at: u32(at + 8), size: u32(at + 12) };
}
const start = name => tables[name].at;
const copy = name => Buffer.from(file.subarray(start(name), start(name) + tables[name].size));

// ---- Names: only a font under the OFL goes on.
const names = new Map();
for (let i = 0; i < u16(start('name') + 2); i++) {
  const at = start('name') + 6 + 12 * i;
  if (u16(at) !== 3 || u16(at + 4) !== 0x409) continue;
  const from = start('name') + u16(start('name') + 4) + u16(at + 10);
  names.set(u16(at + 6), Buffer.from(file.subarray(from, from + u16(at + 8))).swap16().toString('utf16le'));
}
if (!names.get(13)?.includes('SIL Open Font License, Version 1.1')) throw new Error('Not under the SIL Open Font License');

// ---- Where the weight lies on the axis, through avar.
const axis = start('fvar') + u16(start('fvar') + 4);
const [low, normal, high] = [4, 8, 12].map(d => view.getInt32(axis + d) / 65536);
if (u16(start('fvar') + 8) !== 1 || low !== normal) throw new Error('Expected one axis whose default is its lightest');
let place = (WEIGHT - normal) / (high - normal);
const maps = [];
for (let i = 0; i < u16(start('avar') + 8); i++) maps.push([i16(start('avar') + 10 + 4 * i) / 16384, i16(start('avar') + 12 + 4 * i) / 16384]);
const next = maps.findIndex(([from]) => from >= place);
const [a, b] = [maps[next - 1], maps[next]];
place = a[1] + (b[1] - a[1]) * (place - a[0]) / (b[0] - a[0]);

// ---- Which glyph draws each character (cmap format 12).
const cmap = start('cmap');
let sub = 0;
for (let i = 0; i < u16(cmap + 2); i++) if (u16(cmap + u32(cmap + 8 + 8 * i)) === 12) sub = cmap + u32(cmap + 8 + 8 * i);
const glyphOf = new Map();
for (let i = 0; i < u32(sub + 12); i++) {
  const at = sub + 16 + 12 * i;
  for (let c = u32(at); c <= u32(at + 4); c++) glyphOf.set(c, u32(at + 8) + c - u32(at));
}

// Korean text has its own spaces and punctuation in this font ('locl' of hang/KOR): they become the only ones.
const gsub = start('GSUB');
const tagAt = at => file.toString('latin1', at, at + 4);
const listed = (at, tag) => {
  for (let i = 0; i < u16(at); i++) if (tagAt(at + 2 + 6 * i) === tag) return u16(at + 6 + 6 * i);
  throw new Error('No ' + tag + ' in GSUB');
};
const scripts = gsub + u16(gsub + 4), features = gsub + u16(gsub + 6), lookups = gsub + u16(gsub + 8);
const hangul = scripts + listed(scripts, 'hang');
const korean = hangul + listed(hangul + 2, 'KOR ');
const korForm = new Map();
for (let i = 0; i < u16(korean + 4); i++) {
  const record = features + 2 + 6 * u16(korean + 6 + 2 * i);
  if (tagAt(record) !== 'locl') continue;
  const feature = features + u16(record + 4);
  for (let k = 0; k < u16(feature + 2); k++) {
    const lookup = lookups + u16(lookups + 2 + 2 * u16(feature + 4 + 2 * k));
    for (let n = 0; n < u16(lookup + 4); n++) {
      let table = lookup + u16(lookup + 6 + 2 * n), type = u16(lookup);
      if (type === 7) { type = u16(table + 2); table += u32(table + 4); }
      if (type !== 1) throw new Error('Unexpected locl lookup ' + type);
      const cover = table + u16(table + 2), covered = [];
      for (let c = 0; c < u16(cover + 2); c++) {
        if (u16(cover) === 1) covered.push(u16(cover + 4 + 2 * c));
        else for (let id = u16(cover + 4 + 6 * c); id <= u16(cover + 6 + 6 * c); id++) covered.push(id);
      }
      covered.forEach((id, c) => korForm.set(id, u16(table) === 1 ? (id + i16(table + 4)) & 0xffff : u16(table + 6 + 2 * c)));
    }
  }
}
for (const [c, id] of glyphOf) if (korForm.has(id)) glyphOf.set(c, korForm.get(id));

// ---- One glyph at that weight.
const loca = id => start('glyf') + u32(start('loca') + 4 * id);
function outline(id) {
  const at = loca(id), end = loca(id + 1);
  if (at === end) return { ends: [], points: [] };
  const contours = i16(at);
  if (contours < 0) throw new Error('Composite glyph ' + id);
  const ends = Array.from({ length: contours }, (_, i) => u16(at + 10 + 2 * i));
  let p = at + 10 + 2 * contours;
  p += 2 + u16(p);
  const count = ends[contours - 1] + 1, flags = [];
  while (flags.length < count) {
    const flag = file[p++];
    flags.push(flag);
    if (flag & 8) for (let n = file[p++]; n > 0; n--) flags.push(flag);
  }
  const read = (short, same) => {
    let value = 0;
    return flags.map(flag => {
      if (flag & short) value += flag & same ? file[p++] : -file[p++];
      else if (!(flag & same)) { value += i16(p); p += 2; }
      return value;
    });
  };
  const xs = read(2, 16), ys = read(4, 32);
  return { ends, points: flags.map((flag, i) => ({ x: xs[i], y: ys[i], on: !!(flag & 1) })) };
}
const metrics = u16(start('hhea') + 34);
const advanceOf = id => u16(start('hmtx') + 4 * Math.min(id, metrics - 1));
const bearingOf = id => id < metrics ? i16(start('hmtx') + 4 * id + 2) : i16(start('hmtx') + 4 * metrics + 2 * (id - metrics));

const gvar = start('gvar');
const sharedAt = gvar + u32(gvar + 8);
function packedPoints(p) {
  let count = file[p++];
  if (count & 0x80) count = ((count & 0x7f) << 8) | file[p++];
  if (!count) return { p, points: null };
  const points = [];
  let value = 0;
  while (points.length < count) {
    const control = file[p++];
    for (let n = control & 0x7f; n >= 0; n--) {
      if (control & 0x80) { value += u16(p); p += 2; } else value += file[p++];
      points.push(value);
    }
  }
  return { p, points };
}
function packedDeltas(p, count) {
  const deltas = [];
  while (deltas.length < count) {
    const control = file[p++];
    for (let n = control & 0x3f; n >= 0; n--) {
      if (control & 0x80) deltas.push(0);
      else if (control & 0x40) { deltas.push(i16(p)); p += 2; } else deltas.push(view.getInt8(p++));
    }
  }
  return { p, deltas };
}
/** Points a master leaves out follow their two touched neighbours in the contour (IUP). */
function fill(points, ends, given, axisName) {
  const moved = points.map(() => 0);
  let first = 0;
  for (const end of ends) {
    const touched = [];
    for (let i = first; i <= end; i++) if (given.has(i)) touched.push(i);
    if (touched.length) {
      for (let i = first; i <= end; i++) {
        if (given.has(i)) { moved[i] = given.get(i); continue; }
        const after = touched.find(t => t > i) ?? touched[0];
        const before = touched.findLast(t => t < i) ?? touched[touched.length - 1];
        let [lo, hi] = [before, after].map(t => [points[t][axisName], given.get(t)]);
        if (lo[0] > hi[0]) [lo, hi] = [hi, lo];
        const at = points[i][axisName];
        moved[i] = lo[0] === hi[0] ? (lo[1] === hi[1] ? lo[1] : 0)
          : at <= lo[0] ? lo[1] : at >= hi[0] ? hi[1] : lo[1] + (hi[1] - lo[1]) * (at - lo[0]) / (hi[0] - lo[0]);
      }
    }
    first = end + 1;
  }
  return moved;
}
function instance(id) {
  const { ends, points } = outline(id);
  const n = points.length;
  const advance = advanceOf(id);
  const at = k => u16(gvar + 14) & 1 ? u32(gvar + 20 + 4 * k) : 2 * u16(gvar + 20 + 2 * k);
  const head = gvar + u32(gvar + 16) + at(id);
  const dx = points.map(() => 0), dy = points.map(() => 0);
  let wider = 0;
  if (at(id) !== at(id + 1)) {
    const tuples = u16(head);
    let h = head + 4, body = head + u16(head + 2), sharedPoints = null;
    if (tuples & 0x8000) ({ p: body, points: sharedPoints } = packedPoints(body));
    for (let t = tuples & 0xfff; t > 0; t--) {
      const size = u16(h), index = u16(h + 2);
      h += 4;
      let peak;
      if (index & 0x8000) { peak = i16(h) / 16384; h += 2; } else peak = i16(sharedAt + 2 * (index & 0xfff)) / 16384;
      let [from, to] = [Math.min(peak, 0), Math.max(peak, 0)];
      if (index & 0x4000) { [from, to] = [i16(h) / 16384, i16(h + 2) / 16384]; h += 4; }
      const share = peak === 0 || place === peak ? 1 : place <= from || place >= to ? 0
        : place < peak ? (place - from) / (peak - from) : (to - place) / (to - peak);
      let p = body;
      body += size;
      if (!share) continue;
      let own = sharedPoints;
      if (index & 0x2000) ({ p, points: own } = packedPoints(p));
      const which = own ?? Array.from({ length: n + 4 }, (_, i) => i);
      const xs = packedDeltas(p, which.length), ys = packedDeltas(xs.p, which.length);
      const given = deltas => new Map(which.map((point, i) => [point, deltas[i]]));
      const gx = given(xs.deltas), gy = given(ys.deltas);
      fill(points, ends, gx, 'x').forEach((d, i) => { dx[i] += d * share; });
      fill(points, ends, gy, 'y').forEach((d, i) => { dy[i] += d * share; });
      wider += ((gx.get(n + 1) ?? 0) - (gx.get(n) ?? 0)) * share;
    }
  }
  return {
    ends, advance: Math.round(advance + wider),
    left: points.length ? Math.min(...points.map(q => q.x)) - bearingOf(id) : 0,
    points: points.map((q, i) => ({ on: q.on, x: Math.round(q.x + dx[i]), y: Math.round(q.y + dy[i]) })),
  };
}
/** Leaves out on-curve points exactly halfway between two off-curve ones: TrueType draws the same without them. */
function lean({ ends, points, ...rest }) {
  const kept = [], newEnds = [];
  let first = 0;
  for (const end of ends) {
    const ring = points.slice(first, end + 1), from = kept.length;
    ring.forEach((q, i) => {
      const before = ring[(i + ring.length - 1) % ring.length], after = ring[(i + 1) % ring.length];
      const implied = q.on && !before.on && !after.on && 2 * q.x === before.x + after.x && 2 * q.y === before.y + after.y;
      if (!implied) kept.push(q);
    });
    if (kept.length > from) newEnds.push(kept.length - 1);
    first = end + 1;
  }
  return { ends: newEnds, points: kept, ...rest };
}
function pack({ ends, points }) {
  if (!points.length) return Buffer.alloc(0);
  const xs = points.map(q => q.x), ys = points.map(q => q.y);
  const head = Buffer.alloc(12 + 2 * ends.length);
  [ends.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((v, i) => head.writeInt16BE(v, 2 * i));
  ends.forEach((end, i) => head.writeUInt16BE(end, 10 + 2 * i));
  const flags = [], bytes = { x: [], y: [] };
  let last = { x: 0, y: 0 };
  for (const q of points) {
    let flag = q.on ? 1 : 0;
    for (const [name, short, same] of [['x', 2, 16], ['y', 4, 32]]) {
      const d = q[name] - last[name];
      if (d === 0) flag |= same;
      else if (Math.abs(d) < 256) { flag |= short | (d > 0 ? same : 0); bytes[name].push(Math.abs(d)); }
      else bytes[name].push((d >> 8) & 255, d & 255);
    }
    flags.push(flag);
    last = q;
  }
  const packed = [];
  for (let i = 0; i < flags.length;) {
    let run = 1;
    while (run < 256 && flags[i + run] === flags[i]) run++;
    if (run > 1) packed.push(flags[i] | 8, run - 1); else packed.push(flags[i]);
    i += run;
  }
  const body = Buffer.concat([head, Buffer.from([...packed, ...bytes.x, ...bytes.y])]);
  return body.length % 2 ? Buffer.concat([body, Buffer.alloc(1)]) : body;
}

const chars = [...new Set(wanted)].filter(c => glyphOf.has(c)).sort((x, y) => x - y);
const ids = [0, ...new Set(chars.map(c => glyphOf.get(c)))];
const newId = new Map(ids.map((id, i) => [id, i]));
const glyphs = ids.map(id => lean(instance(id)));

// Syllables repeat the same strokes: one drawn alike in several places is stored once, as a component.
const strokes = new Map();
for (const glyph of glyphs) {
  let first = 0;
  glyph.strokes = glyph.ends.map((end) => {
    const points = glyph.points.slice(first, end + 1);
    first = end + 1;
    const [x, y] = [Math.min(...points.map(q => q.x)), Math.min(...points.map(q => q.y))];
    const key = points.map(q => `${q.x - x},${q.y - y},${q.on}`).join(' ');
    const stroke = strokes.get(key) ?? { uses: 0, points: points.map(q => ({ ...q, x: q.x - x, y: q.y - y })) };
    stroke.uses += 1;
    strokes.set(key, stroke);
    return { stroke, x, y };
  });
}
// Every use costs about 7 bytes and every component about 26, against 2.5 a point: fewer, larger ones are worth it.
for (const stroke of strokes.values()) stroke.worth = (stroke.uses - 1) * stroke.points.length * 2.5 > stroke.uses * 7 + 26;
for (const glyph of glyphs.slice()) {
  const common = glyph.strokes.filter(({ stroke }) => stroke.worth);
  if (!common.length || glyph.strokes.length === 1) continue;
  const rest = glyph.strokes.filter(({ stroke }) => !stroke.worth);
  // A glyph is either drawn or put together, so what only it has becomes one component of its own.
  if (rest.length) {
    const points = rest.flatMap(({ stroke, x, y }) => stroke.points.map(q => ({ ...q, x: q.x + x, y: q.y + y })));
    let end = -1;
    glyphs.push({ ends: rest.map(({ stroke }) => { end += stroke.points.length; return end; }), points, advance: 0 });
  }
  glyph.parts = [...common, ...(rest.length ? [{ stroke: { id: glyphs.length - 1 }, x: 0, y: 0 }] : [])];
}
for (const stroke of new Set(glyphs.flatMap(glyph => glyph.parts?.map(part => part.stroke) ?? []))) {
  if (stroke.id !== undefined) continue;
  stroke.id = glyphs.length;
  glyphs.push({ ends: [stroke.points.length - 1], points: stroke.points, advance: 0 });
}
if (glyphs.length > 0xffff) throw new Error('Too many glyphs');
function compose({ points, parts }) {
  const xs = points.map(q => q.x), ys = points.map(q => q.y);
  const head = [-1, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const words = parts.flatMap(({ stroke, x, y }, i) => {
    const small = x >= -128 && x < 128 && y >= -128 && y < 128;
    const flags = 2 | (small ? 0 : 1) | (i < parts.length - 1 ? 32 : 0);
    return [flags, stroke.id, ...(small ? [((x & 255) << 8) | (y & 255)] : [x, y])];
  });
  const data = Buffer.alloc(2 * (head.length + words.length));
  [...head, ...words].forEach((v, i) => data.writeUInt16BE(v & 0xffff, 2 * i));
  return data;
}

const glyf = [], offsets = [0], full = ids.length + 1;
// Components have no width: after the first one only their left edge is listed.
const hmtx = Buffer.alloc(4 * full + 2 * Math.max(0, glyphs.length - full));
const box = [Infinity, Infinity, -Infinity, -Infinity];
let maxParts = 0, widest = 0, minLeft = Infinity, minRight = Infinity, maxExtent = -Infinity, maxPoints = 0, maxContours = 0;
glyphs.forEach((glyph, i) => {
  const data = glyph.parts ? compose(glyph) : pack(glyph);
  glyf.push(data);
  offsets.push(offsets[i] + data.length);
  let left = 0;
  if (glyph.points.length) {
    left = data.readInt16BE(2);
    const right = data.readInt16BE(6);
    [0, 1].forEach(k => { box[k] = Math.min(box[k], data.readInt16BE(2 + 2 * k)); box[k + 2] = Math.max(box[k + 2], data.readInt16BE(6 + 2 * k)); });
    minLeft = Math.min(minLeft, left); minRight = Math.min(minRight, glyph.advance - right); maxExtent = Math.max(maxExtent, right);
    maxPoints = Math.max(maxPoints, glyph.points.length); maxContours = Math.max(maxContours, glyph.ends.length);
    maxParts = Math.max(maxParts, glyph.parts?.length ?? 0);
  }
  widest = Math.max(widest, glyph.advance);
  if (i < full) hmtx.writeUInt16BE(glyph.advance, 4 * i);
  hmtx.writeInt16BE(left, i < full ? 4 * i + 2 : 4 * full + 2 * (i - full));
});
const locaTable = Buffer.alloc(4 * offsets.length);
offsets.forEach((offset, i) => locaTable.writeUInt32BE(offset, 4 * i));

// cmap: format 4, all characters are in the basic plane.
const runs = [];
for (const c of chars) {
  const id = newId.get(glyphOf.get(c)), last = runs.at(-1);
  if (last && last.to + 1 === c && last.delta === ((id - c) & 0xffff)) last.to = c;
  else runs.push({ from: c, to: c, delta: (id - c) & 0xffff });
}
runs.push({ from: 0xffff, to: 0xffff, delta: 1 });
const power = 2 ** Math.floor(Math.log2(runs.length));
const words = [4, 16 + 8 * runs.length, 0, 2 * runs.length, 2 * power, Math.log2(power), 2 * runs.length - 2 * power,
  ...runs.map(r => r.to), 0, ...runs.map(r => r.from), ...runs.map(r => r.delta), ...runs.map(() => 0)];
const cmapTable = Buffer.alloc(12 + 2 * words.length);
[0, 1, 3, 1, 0, 12].forEach((v, i) => cmapTable.writeUInt16BE(v, 2 * i));
words.forEach((v, i) => cmapTable.writeUInt16BE(v, 12 + 2 * i));

const texts = [
  [0, names.get(0)], [1, FAMILY], [2, 'Regular'], [3, FILE + ' 1.0'], [4, FAMILY], [5, 'Version 1.0; from Noto Serif KR ' + names.get(5)],
  [6, FILE], [13, names.get(13)], [14, names.get(14)],
].map(([id, text]) => [id, Buffer.from(text, 'utf16le').swap16()]);
const nameTable = Buffer.alloc(6 + 12 * texts.length);
nameTable.writeUInt16BE(texts.length, 2); nameTable.writeUInt16BE(nameTable.length, 4);
let textAt = 0;
texts.forEach(([id, text], i) => {
  [3, 1, 0x409, id, text.length, textAt].forEach((v, k) => nameTable.writeUInt16BE(v, 6 + 12 * i + 2 * k));
  textAt += text.length;
});

const head = copy('head'), hhea = copy('hhea'), maxp = copy('maxp'), os2 = copy('OS/2'), post = copy('post');
head.writeUInt32BE(0, 8);
box.forEach((v, i) => head.writeInt16BE(v, 36 + 2 * i));
head.writeInt16BE(1, 50);
[[widest, 10], [minLeft, 12], [minRight, 14], [maxExtent, 16], [full, 34]].forEach(([v, at]) => hhea.writeInt16BE(v, at));
[[glyphs.length, 4], [maxPoints, 6], [maxContours, 8], [maxPoints, 10], [maxContours, 12], [maxParts, 28], [1, 30]].forEach(([v, at]) => maxp.writeUInt16BE(v, at));
// Declared as a regular weight, so that no one thickens it when a style asks for 400.
os2.writeUInt16BE(400, 4);
os2.writeUInt16BE(chars[0], 64); os2.writeUInt16BE(chars.at(-1), 66);

const result = { 'OS/2': os2, cmap: cmapTable, glyf: Buffer.concat(glyf), head, hhea, hmtx, loca: locaTable, maxp, name: Buffer.concat([nameTable, ...texts.map(([, t]) => t)]), post };
const sum = buffer => {
  let total = 0;
  for (let i = 0; i < buffer.length; i += 4) total = (total + ((buffer[i] << 24) | ((buffer[i + 1] ?? 0) << 16) | ((buffer[i + 2] ?? 0) << 8) | (buffer[i + 3] ?? 0))) >>> 0;
  return total;
};
const list = Object.entries(result), pow = 2 ** Math.floor(Math.log2(list.length));
const directory = Buffer.alloc(12 + 16 * list.length);
directory.writeUInt32BE(0x00010000, 0);
[list.length, 16 * pow, Math.log2(pow), 16 * list.length - 16 * pow].forEach((v, i) => directory.writeUInt16BE(v, 4 + 2 * i));
let at = directory.length, headAt = 0;
const parts = [directory];
list.forEach(([tag, data], i) => {
  directory.write(tag, 12 + 16 * i, 'latin1');
  [sum(data), at, data.length].forEach((v, k) => directory.writeUInt32BE(v, 16 + 16 * i + 4 * k));
  if (tag === 'head') headAt = at;
  const padded = Buffer.concat([data, Buffer.alloc((4 - data.length % 4) % 4)]);
  parts.push(padded);
  at += padded.length;
});
const font = Buffer.concat(parts);
font.writeUInt32BE((0xb1b0afba - sum(font)) >>> 0, headAt + 8);
writeFileSync(out, font);
const missing = wanted.filter(c => !glyphOf.has(c)).map(c => String.fromCodePoint(c)).join('');
const wide = c => glyphs[newId.get(glyphOf.get(c.codePointAt(0)))].advance;
console.log(glyphs.filter(glyph => glyph.parts).length, 'put together,', ids.length, 'of', glyphs.length);
console.log(`${out}\n${chars.length} characters, ${glyphs.length} glyphs, ${font.length} bytes; missing: ${missing || 'none'}`);
console.log('advances', Object.fromEntries([...'가힣 .,!?0aeimAMW…「ㄱ'].map(c => [c, wide(c)])));
