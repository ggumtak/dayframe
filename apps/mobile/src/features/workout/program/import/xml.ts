import { SaxesParser, type SaxesTagNS } from 'saxes';
import { ensure, WorkbookError, xlsxLimits as limit, type Yield } from './limits.ts';
import type { WorkbookZip } from './zip.ts';

type Handlers = {
  open?: (name: string, tag: SaxesTagNS) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
};
export type XmlBudget = { tags: number; cells: number; text: number };

export async function xml(bytes: Uint8Array, root: string, handlers: Handlers, budget: XmlBudget, pause: Yield) {
  try {
    const parser = new SaxesParser({ xmlns: true, position: false });
    let depth = 0;
    parser.on('doctype', () => { throw new WorkbookError('xml'); });
    parser.on('opentag', tag => {
      ensure(++depth <= limit.depth && ++budget.tags <= limit.tags && Object.keys(tag.attributes).length <= 128, 'limit');
      if (depth === 1) ensure(tag.local === root, 'xml');
      handlers.open?.(tag.local, tag);
    });
    parser.on('closetag', tag => {
      handlers.close?.(tag.local);
      depth--;
    });
    if (handlers.text) {
      parser.on('text', handlers.text);
      parser.on('cdata', handlers.text);
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (let start = 0; start < bytes.length;) {
      let end = Math.min(start + 8192, bytes.length);
      // Keep each UTF-8 sequence together without requiring streaming support
      // from the platform's TextDecoder.
      while (end < bytes.length && end > start && (bytes[end] & 192) === 128) end--;
      ensure(end > start, 'xml');
      parser.write(decoder.decode(bytes.subarray(start, end)));
      start = end;
      await pause();
    }
    parser.close();
  } catch (error) {
    // Never include parser text, paths, coordinates or the source exception.
    throw error instanceof WorkbookError ? error : new WorkbookError('xml');
  }
}

export const attr = (tag: SaxesTagNS, key: string) => tag.attributes[key]?.value;

function resolvePath(parent: string, target: string) {
  ensure(target && target.length < 512 && !/[\\:?#%\0]/.test(target), 'zip');
  const stack = target.startsWith('/') ? [] : parent.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') ensure(stack.pop(), 'zip');
    else stack.push(part);
  }
  return stack.join('/');
}

async function relationships(zip: WorkbookZip, path: string, parent: string, budget: XmlBudget, pause: Yield) {
  const items = new Map<string, { type: string; path: string }>();
  await xml(await zip.read(path), 'Relationships', { open(name, tag) {
    if (name !== 'Relationship' || attr(tag, 'TargetMode') === 'External') return;
    const type = attr(tag, 'Type')?.split('/').pop();
    if (type !== 'worksheet' && type !== 'sharedStrings' && type !== 'officeDocument') return;
    const id = attr(tag, 'Id'), target = attr(tag, 'Target');
    ensure(id && target && !items.has(id), 'xml');
    ensure(items.size < limit.entries, 'limit');
    items.set(id, { type, path: resolvePath(parent, target) });
  } }, budget, pause);
  return items;
}

export async function workbookParts(zip: WorkbookZip, budget: XmlBudget, pause: Yield) {
  let path = 'xl/workbook.xml';
  if (zip.has('_rels/.rels')) {
    const root = await relationships(zip, '_rels/.rels', '', budget, pause);
    path = [...root.values()].find(r => r.type === 'officeDocument')?.path ?? path;
  }
  const pos = path.lastIndexOf('/') + 1;
  const rels = await relationships(zip, path.slice(0, pos) + '_rels/' + path.slice(pos) + '.rels', path, budget, pause);
  const sheets = new Map<string, string>();
  let date1904 = false;
  await xml(await zip.read(path), 'workbook', { open(name, tag) {
    if (name === 'workbookPr') date1904 = /^(1|true)$/i.test(attr(tag, 'date1904') ?? '');
    if (name !== 'sheet') return;
    const title = attr(tag, 'name')?.normalize('NFC').replace(/\s/g, '').toLowerCase();
    if (!title || !/^(home|프로그램[123]?)$/.test(title)) return;
    const id = Object.values(tag.attributes).find(a => a.local === 'id')?.value;
    const rel = id && rels.get(id);
    const key = title === '프로그램' ? '프로그램1' : title;
    ensure(rel && rel.type === 'worksheet' && zip.has(rel.path) && !sheets.has(key), 'sheets');
    sheets.set(key, rel.path);
  } }, budget, pause);
  const programs = [1, 2, 3].map(n => sheets.get('프로그램' + n));
  ensure(programs.every(Boolean) && new Set(sheets.values()).size === sheets.size, 'sheets');
  const shared = [...rels.values()].find(r => r.type === 'sharedStrings')?.path ??
    (zip.has('xl/sharedStrings.xml') ? 'xl/sharedStrings.xml' : undefined);
  return { programs: programs as string[], home: sheets.get('home'), shared, date1904 };
}
