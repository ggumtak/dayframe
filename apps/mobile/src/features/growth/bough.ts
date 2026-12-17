// An ink drawing in a fixed 360 × 186 viewBox. A slot belongs to an ordinal,
// never the current total or the screen width. Each new blade adds only paths.
export type Blade = { stem: string; face: string; fold: string; vein: string; tone: number };
const rad = Math.PI / 180;
const point = (x: number, y: number) => Math.round(x * 10) / 10 + ' ' + Math.round(y * 10) / 10;

function blade(x: number, y: number, angle: number, length: number, wide: number, tone: number, stem = ''): Blade {
  const dx = Math.cos(angle * rad), dy = Math.sin(angle * rad);
  const at = (s: number, t: number) => point(x + s * length * dx - t * wide * dy, y + s * length * dy + t * wide * dx);
  const base = 'M' + at(0, 0);
  const tip = at(1, 0);
  // Keep all silhouettes clockwise so overlapping blades in a compound path stay opaque.
  const front = base + 'C' + (wide > 0
    ? at(0.22, -1.16) + ' ' + at(0.72, -0.86)
    : at(0.25, 1.55) + ' ' + at(0.72, 0.8)) + ' ' + tip;
  const back = 'C' + (wide > 0
    ? at(0.72, 0.8) + ' ' + at(0.25, 1.55)
    : at(0.72, -0.86) + ' ' + at(0.22, -1.16)) + ' ' + at(0, 0) + 'Z';
  if (length < 10) return { stem, face: front + back, fold: '', vein: '', tone };
  const mid = base + 'Q' + at(0.45, -0.23) + ' ' + tip;
  const vein = base + 'Q' + at(0.26, -0.16) + ' ' + at(0.84, -0.07);
  return { stem, face: front + back, fold: mid + back, vein, tone };
}

// Young central shoot. The new growth progressively forks left and right.
const shoots: [number, number, number, number, number, number, string?][] = [
  [178, 110, -30, 56, 16, 3, 'M171 165C182 147 160 130 178 110'],
  [171, 130, -152, 47, -14, 2],
  [174, 145, -7, 34, 10, 1],
  [183, 85, -119, 43, -12, 2, 'M178 110Q186 100 183 85'],
  [183, 85, -47, 42, 12, 3],
  [143, 88, -149, 34, 9, 3, 'M171 136C164 110 164 102 143 88'],
  [143, 88, -104, 31, -8, 1],
  [221, 120, -19, 39, 11, 2, 'M174 148C190 124 205 130 221 120'],
  [221, 120, -73, 32, -9, 1],
  [151, 94, -76, 24, 7, 2],
  [113, 109, -167, 29, -8, 1, 'M169 130Q143 98 113 109'],
  [113, 109, -131, 25, 7, 2],
  [236, 81, -42, 32, 9, 3, 'M207 126Q218 91 236 81'],
  [235, 82, -97, 26, -8, 2],
  [229, 87, -4, 26, -8, 1],
  [181, 61, -83, 30, 9, 2, 'M182 98Q185 74 181 61'],
  [181, 61, -138, 25, 7, 1],
  [162, 143, -172, 36, -9, 1, 'M175 157Q171 145 162 143'],
  [216, 122, 12, 29, 8, 3],
  [205, 128, 29, 24, 6, 1],
];

// The curves start on one of the first twenty stems. A pair of branches is
// interleaved at a time, keeping the silhouette balanced at intermediate counts.
type Twig = [number, number, number, number, number, number];
const arms: Twig[] = [
  [155,98,115,97,81,65], [212,114,236,100,284,88],
  [171,124,162,69,130,42], [182,98,220,90,220,39],
  [159,116,129,137,80,123], [199,129,234,133,280,119],
  [180,105,181,56,159,30], [224,96,257,89,255,47],
];
const tips: Twig[] = [
  [101,126,71,116,37,90], [253,96,285,98,319,76],
  [120,92,88,89,61,52], [231,94,260,68,288,53],
  [139,51,117,35,101,28], [208,79,211,49,205,24],
  [113,122,80,135,55,137], [254,124,284,120,314,111],
  [98,75,64,76,38,62], [273,89,274,71,304,65],
  [124,85,99,64,93,46], [245,63,252,42,266,31],
  [159,61,143,49,145,23], [182,68,183,32,188,19],
  [135,125,112,150,89,146], [236,126,251,151,283,142],
  [77,118,54,115,32,123], [279,119,308,124,334,110],
  [112,84,93,60,73,74], [233,78,238,49,225,26],
];

function spray(twig: Twig, i: number, branch: number, size: number) {
  const [ax, ay, bx, by, cx, cy] = twig;
  const t = i === 0 ? 1 : 1 - Math.ceil(i / 2) * 0.145;
  const u = 1 - t;
  const x = u*u*ax + 2*t*u*bx + t*t*cx;
  const y = u*u*ay + 2*t*u*by + t*t*cy;
  const angle = Math.atan2(u * (by - ay) + t * (cy - by), u * (bx - ax) + t * (cx - bx)) / rad;
  const sign = i % 2 ? -1 : 1;
  const turn = i ? sign * (36 + (i * 43 + branch * 11) % 38) : 0;
  const length = size * (1 - (i * 3 + branch * 7) % 11 / 38) * (1 - i * 0.019);
  const stem = i === 0 ? `M${point(ax, ay)}Q${point(bx, by)} ${point(cx, cy)}` : '';
  return blade(x, y, angle + turn, length, sign * length * 0.265, (branch * 7 + i * 3) % 4, stem);
}

function grow(index: number): Blade {
  if (index < shoots.length) return blade(...shoots[index]);
  const n = index - shoots.length;
  if (n < 80) return spray(arms[n % arms.length], Math.floor(n / arms.length), n % arms.length, 20);
  if (n < 280) return spray(tips[n % tips.length], Math.floor((n - 80) / tips.length), n % tips.length, 13.5);
  // Fine secondary sprays in the crown. No random layout or per-leaf React components.
  const twig = tips[(n - 280) % tips.length];
  const [ax, ay, bx, by, cx, cy] = twig;
  const tier = Math.floor((n - 280) / 140);
  const side = tier % 2 ? -1 : 1;
  const t = 0.25 + (tier * 0.382 % 0.7);
  const u = 1 - t;
  const x = u*u*ax + 2*t*u*bx + t*t*cx, y = u*u*ay + 2*t*u*by + t*t*cy;
  const angle = Math.atan2(cy - ay, cx - ax) + side * (0.55 + (tier % 3) * 0.4);
  const reach = 17 + tier % 5;
  return spray([x, y, x + 8 * Math.cos(angle), y + 8 * Math.sin(angle),
    Math.max(14, Math.min(346, x + reach * Math.cos(angle))),
    Math.max(12, Math.min(153, y + reach * Math.sin(angle)))],
    Math.floor((n - 280) / tips.length) % 7, n % tips.length + tier, 8);
}

const cache: Blade[] = [];
export function foliage(count: number) {
  const leaves = Math.min(count, 1000);
  while (cache.length < leaves) cache.push(grow(cache.length));
  return cache.slice(0, leaves);
}

// Painted in a handful of compound paths. Draw the five largest leaves last,
// to keep their veins readable when the outer sprays have grown in.
export function drawing(count: number) {
  const leaves = foliage(count);
  return [leaves.slice(100), leaves.slice(20, 100), leaves.slice(5, 20), leaves.slice(0, 5)]
    .map((set, level) => ({
      level,
      wood: set.map(s => s.stem).join(''),
      faces: [0, 1, 2, 3].map(t => set.filter(s => s.tone === t).map(s => s.face).join('')),
      fold: set.map(s => s.fold).join(''),
      vein: set.map(s => s.vein).join(''),
    })).filter(group => group.wood || group.faces.some(Boolean));
}
