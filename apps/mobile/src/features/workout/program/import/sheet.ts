import { ensure, xlsxLimits as limit, type Yield } from './limits.ts';
import { attr, xml, type XmlBudget } from './xml.ts';

export type Cells = ReadonlyMap<number, string>;
export type Sheet = { rows: [number, Cells][] };
const address = (input: string) => {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(input);
  ensure(match, 'xml');
  let col = 0;
  for (const ch of match[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
  const row = Number(match[2]);
  ensure(col <= limit.columns && row <= limit.rows, 'limit');
  return { row, col };
};

// The same rules apply to shared strings, inline strings and rich runs.
// Phonetic guides and formulas aren't visible cell text.
function collector() {
  let reading = false, phonetic = false, text = '';
  return {
    open(name: string) {
      if (name === 'rPh') phonetic = true;
      if (name === 't' && !phonetic) reading = true;
    },
    close(name: string) {
      if (name === 'rPh') phonetic = false;
      if (name === 't') reading = false;
    },
    text(chunk: string) {
      if (!reading) return;
      ensure(text.length + chunk.length <= limit.cellText, 'limit');
      text += chunk;
    },
    take() {
      const result = text.replace(/_x000[dD]_\n?/g, '\n').replace(/_x000[aA]_/g, '\n').replace(/\r\n?/g, '\n');
      reading = phonetic = false;
      text = '';
      return result;
    },
  };
}

export async function sharedStrings(data: Uint8Array, budget: XmlBudget, pause: Yield) {
  const list: string[] = [], value = collector();
  let active = false;
  await xml(data, 'sst', {
    open(name) {
      if (name === 'si') {
        ensure(!active, 'xml');
        active = true;
      }
      if (active) value.open(name);
    },
    close(name) {
      value.close(name);
      if (name === 'si') {
        ensure(list.length < limit.strings, 'limit');
        list.push(value.take());
        active = false;
      }
    },
    text: value.text,
  }, budget, pause);
  return list;
}

export async function worksheet(data: Uint8Array, strings: string[], budget: XmlBudget, pause: Yield): Promise<Sheet> {
  const rows = new Map<number, Map<number, string>>(), merges: string[] = [];
  const inline = collector();
  let inData = false, inRow = false, inValue = false, inCell = false, inInline = false;
  let row = 0, col = 0, type = '', raw = '';
  await xml(data, 'worksheet', {
    open(name, tag) {
      if (name === 'mergeCell') {
        ensure(merges.length < limit.merges, 'limit');
        merges.push(attr(tag, 'ref') ?? '');
      }
      if (name === 'sheetData') inData = true;
      if (!inData) return;
      if (name === 'row') {
        ensure(!inRow, 'xml');
        inRow = true;
        row = Number(attr(tag, 'r') ?? row + 1);
        ensure(Number.isInteger(row) && row > 0 && row <= limit.rows, 'limit');
        col = 0;
      } else if (name === 'c') {
        ensure(inRow && !inCell, 'xml');
        ensure(++budget.cells <= limit.cells, 'limit');
        inCell = true;
        const ref = attr(tag, 'r');
        const point = ref ? address(ref) : { row, col: col + 1 };
        ensure(point.row === row && point.col > col, 'xml');
        col = point.col;
        ensure(col <= limit.columns, 'limit');
        type = attr(tag, 't') ?? 'n';
        raw = '';
      } else if (name === 'v' && inCell) inValue = true;
      else if (name === 'is' && inCell) inInline = true;
      if (inInline) inline.open(name);
    },
    text(chunk) {
      if (inInline) inline.text(chunk);
      if (inValue) {
        ensure(raw.length + chunk.length <= limit.cellText, 'limit');
        raw += chunk;
      }
    },
    close(name) {
      if (inInline) inline.close(name);
      if (name === 'is') inInline = false;
      if (name === 'v') inValue = false;
      if (name === 'row') inRow = false;
      if (name === 'sheetData') inData = false;
      if (name !== 'c' || !inCell) return;
      inCell = false;
      const rich = inline.take();
      let value = type === 'inlineStr' ? rich : raw.trim();
      if (type === 's' && value) {
        ensure(/^\d+$/.test(value) && +value < strings.length, 'xml');
        value = strings[+value];
      }
      value = value.trim();
      if (!value) return;
      ensure((budget.text += value.length) <= limit.text, 'limit');
      if (!rows.has(row)) rows.set(row, new Map());
      const cells = rows.get(row)!;
      ensure(!cells.has(col), 'xml');
      cells.set(col, value);
    },
  }, budget, pause);
  // Only an anchor owns a merged value. Repeating a vertical exercise label
  // into the row underneath would turn a continuation into a new exercise.
  let covered = 0;
  for (const range of merges) {
    const pair = range.split(':');
    ensure(pair.length === 2, 'xml');
    const a = address(pair[0]), b = address(pair[1]);
    ensure(b.row >= a.row && b.col >= a.col, 'xml');
    covered += (b.col - a.col + 1) * (b.row - a.row + 1);
    ensure(covered <= limit.cells, 'limit');
    for (let r = a.row; r <= b.row; r++) {
      const cells = rows.get(r);
      if (cells) for (let c = a.col; c <= b.col; c++) if (r !== a.row || c !== a.col) cells.delete(c);
      if ((r - a.row) % 128 === 127) await pause();
    }
  }
  return { rows: [...rows].filter(([, cells]) => cells.size).sort(([a], [b]) => a - b) };
}
