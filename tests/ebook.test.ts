import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EBOOK_MARKS, ebookBounds, ebookFormat, ebookKey, ebookMark, type EbookPage, ebookTotal, editEbook, isEbookKey,
  mergeEbooks, readEbook, toOriginalPage,
} from '../packages/shared/ebook.ts';
import { isReadingKey, READING_LIMITS } from '../packages/shared/reading.ts';
import { id } from './readingFixtures.ts';

const day = '2028-04-25';
const mark = (page: number, total: number, through: number, on = day) => ({ day: on, page, total, through });

test('converts an e-book page to the original page: 40 of 200 is 20 of 100', () => {
  assert.equal(toOriginalPage(40, 200, 100), 20);
  assert.equal(toOriginalPage(41, 200, 100), 20);
  assert.equal(toOriginalPage(0, 200, 100), 0);
  assert.equal(toOriginalPage(199, 200, 100), 99);
  assert.equal(toOriginalPage(200, 200, 100), 100);
  assert.equal(toOriginalPage(201, 200, 100), null);
  for (const args of [[-1, 200, 100], [1.5, 200, 100], [NaN, 200, 100], [1, 0, 100], [1, 200, 0], [1, 200, 100_001]]) {
    assert.equal(toOriginalPage(args[0], args[1], args[2]), null);
  }
});

test('awkward ratios stay monotonic on every page, never pass the total and end exactly on it', () => {
  const max = READING_LIMITS.pages;
  for (const [ebook, original] of [[7, 300], [300, 7], [613, 352], [997, 991], [1, 512], [512, 1], [max, max - 1], [max - 1, max], [max, 3]]) {
    let previous = 0;
    for (let page = 0; page <= ebook; page++) {
      const through = toOriginalPage(page, ebook, original)!;
      if (through < previous || through > original || (page < ebook && through >= original && ebook >= original)) {
        assert.fail([page, ebook, original, through].join());
      }
      // Exact floor, checked without floating point.
      if (BigInt(through) !== BigInt(page) * BigInt(original) / BigInt(ebook)) assert.fail([page, ebook, original].join());
      previous = through;
    }
    assert.equal(previous, original);
  }
});

test('the allowed e-book range is exactly the pages that convert into the allowed original pages', () => {
  for (const [ebook, original] of [[200, 100], [7, 30], [30, 7], [613, 352]]) {
    for (let from = 0; from <= original; from += 3) for (const to of [from, Math.min(original, from + 4), original]) {
      const pages = Array.from({ length: ebook + 1 }, (_, p) => p).filter(p => {
        const through = toOriginalPage(p, ebook, original)!;
        return through >= from && through <= to;
      });
      assert.deepEqual(ebookBounds(from, to, ebook, original), pages.length ? { min: pages[0], max: pages.at(-1) } : null);
    }
  }
});

test('a changed total only affects later entries and the typed page shows only while its bookmark stands', () => {
  let page = editEbook(undefined, id(1), id(10), { total: 200 });
  assert.equal(ebookFormat(page), 'ebook');
  page = editEbook(page, id(1), id(11), { format: 'ebook', mark: mark(40, 200, 20) });
  page = editEbook(page, id(1), id(12), { total: 320 });
  assert.deepEqual(page.marks[day], { op: id(11), page: 40, total: 200, through: 20 });
  assert.equal(ebookTotal(page), 320);
  assert.equal(ebookMark(page, day, 20)?.page, 40);
  assert.equal(ebookMark(page, '2028-04-26', 20)?.page, 40);
  assert.equal(ebookMark(page, day, 21), undefined);
  assert.equal(ebookMark(page, '2028-04-24', 20), undefined);
  assert.equal(ebookFormat(editEbook(page, id(1), id(13), { format: 'paper' })), 'paper');
  assert.equal(ebookFormat(editEbook(page, id(1), id(13), { total: null })), 'paper');
  assert.equal(ebookFormat(undefined), 'paper');
});

test('merging two devices keeps both edits, is the same from either side and does not undo an acknowledged change', () => {
  const base = editEbook(undefined, id(1), id(10), { total: 200 });
  const a = editEbook(base, id(1), id(21), { format: 'ebook', mark: mark(40, 200, 20) });
  const b = editEbook(editEbook(base, id(1), id(22), { total: 320 }), id(1), id(23), { format: 'paper', mark: mark(8, 200, 4, '2028-04-20') });
  const merged = mergeEbooks(base, a, b);
  assert.deepEqual(merged, mergeEbooks(base, b, a));
  assert.deepEqual(mergeEbooks(base, merged, b), merged);
  assert.equal(merged.total.value, 320);
  assert.equal(merged.format!.value, 'paper');
  assert.deepEqual(Object.keys(merged.marks).sort(), ['2028-04-20', day]);
  // A device whose clock runs behind still wins with the only change.
  const slow = editEbook(b, id(1), id(5), { total: 100 });
  assert.equal(mergeEbooks(b, slow, b).total.value, 100);
  assert.equal(mergeEbooks(undefined, a, b).total.value, 320);
});

test('the note is bounded, strict and never mistaken for a reading record', () => {
  let page: EbookPage | undefined;
  for (let i = 0; i < EBOOK_MARKS + 5; i++) {
    const on = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    page = editEbook(page, id(1), id(100 + i), { mark: mark(1, 200, 0, on) });
  }
  assert.equal(Object.keys(page!.marks).length, EBOOK_MARKS);
  assert.ok(!page!.marks['2026-01-05'] && page!.marks['2026-01-06']);
  assert.ok(JSON.stringify(page).length < 60_000);
  const key = ebookKey(id(1));
  // The shape the shipped exchange accepts. Anything else would fail the whole sync.
  assert.match(key, /^dayframe-[a-z0-9-]+(\/[0-9]{4}-[0-9]{2}-[0-9]{2})?$/);
  assert.ok(isEbookKey(key) && !isReadingKey(key) && !key.startsWith('dayframe-reading-v1-'));
  const good = editEbook(undefined, id(1), id(10), { total: 200, format: 'ebook', mark: mark(40, 200, 20) });
  assert.deepEqual(readEbook(key, good), good);
  for (const bad of [null, [], { ...good, version: 2 }, { ...good, extra: 1 }, { ...good, id: id(2) }, { ...good, total: { op: id(1), value: 0 } },
    { ...good, format: { op: id(1), value: 'audio' } }, { ...good, marks: { x: good.marks[day] } },
    { ...good, marks: { [day]: { ...good.marks[day], page: 201 } } }]) assert.throws(() => readEbook(key, bad));
  assert.throws(() => editEbook(good, id(1), id(11), { mark: mark(201, 200, 100) }));
});
