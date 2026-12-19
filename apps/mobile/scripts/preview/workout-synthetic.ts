// Test and offline preview only. Never read a file or bundle a workbook.
import { strToU8, zipSync } from 'fflate';

export const options = { id: 'galaxy', name: '우주 여행', date: '2026-01-02', importedAt: Date.UTC(2026, 0, 2) };
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relRoot = 'http://schemas.openxmlformats.org/package/2006/relationships';
const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const letters = (n: number): string => (n > 26 ? letters(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
const shared = (n: number) => ({ raw: 't="s"><v>' + n + '</v>' });
const rich = (s: string, end: string) => ({ raw: 't="inlineStr"><is><r><t xml:space="preserve">' + escape(s) +
  '</t></r><r><t>' + escape(end) + '</t></r><rPh sb="0" eb="1"><t>OMIT-PHONETIC</t></rPh></is>' });
const numeric = (n: number) => ({ raw: '><f>1+1</f><v>' + n + '</v>' });
type Cell = string | number | { raw: string } | undefined;

// Every sheet is built in memory. No sample files or user-supplied values.
export function sheetBuilder() {
  const rows = new Map<number, Map<number, Cell>>(), merges: string[] = [];
  const put = (row: number, start: number, ...values: Cell[]) => {
    if (!rows.has(row)) rows.set(row, new Map());
    values.forEach((value, offset) => {
      if (value !== undefined) rows.get(row)!.set(start + offset, value);
    });
  };
  function cell(ref: string, value: Cell) {
    const body = typeof value === 'number' ? '><v>' + value + '</v>' :
      typeof value === 'object' ? value.raw : 't="inlineStr"><is><t>' + escape(value ?? '') + '</t></is>';
    return '<c r="' + ref + '" ' + body + '</c>';
  }
  return {
    put, merge: (range: string) => merges.push('<mergeCell ref="' + range + '"/>'),
    xml: () => xmlHead + '<worksheet xmlns="' + ns + '"><sheetData>' +
      [...rows].sort(([a], [b]) => a - b).map(([r, cells]) => '<row r="' + r + '">' +
        [...cells].sort(([a], [b]) => a - b).map(([c, value]) => cell(letters(c) + r, value)).join('') + '</row>').join('') +
      '</sheetData>' + (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.join('') + '</mergeCells>' : '') +
      '</worksheet>',
  };
}
function programSheet(block: number, variant: number) {
  const s = sheetBuilder();
  const head = variant === 3 ? 4 : 2;
  for (let i = 0; i < 4; i++) {
    const c = 2 + 9 * i, week = variant === 2 ? 4 * (block - 1) + i + 1 : i + 1;
    s.put(head, c + 1, variant % 2 ? ' Exercise ' : shared(1), 'Sets', 'Reps', 'RPE', 'Load', 'aReps', 'Memo');
    let row = head + 1 + variant + (i + block) % 3;
    for (let d = 1; d <= 6; d++) {
      const label = 'W' + week + (variant === 1 ? ' D' : 'D') + d;
      if (d >= 5) {
        s.put(row, c, label + ' (선택사항)', rich('성운 젓기\n', '달빛 감기'));
        s.merge(letters(c + 1) + row + ':' + letters(c + 5) + row);
        row += 2;
        continue;
      }
      if (variant === 1) s.put(row++, c, label);
      s.put(row, c, variant === 1 ? undefined : label, shared(0), 1, '8~12', '@7.5', 999, 33, 'OMIT-LOG');
      if (variant !== 1) s.merge(letters(c) + row + ':' + letters(c) + (row + 5));
      s.merge(letters(c + 1) + row + ':' + letters(c + 1) + (row + 1));
      s.put(row + 1, c + 1, variant === 2 ? 'OMIT-COVERED' : undefined, numeric(2), 8, '@7');
      if (variant === 3) s.put(row + 2, c + 2, 1, '6–9', 6.5);
      row += variant === 3 ? 3 : 2;
      s.put(row++, c + 1, rich('별', ' 한 바퀴'), 2, '30s', 6);
      s.put(row++, c + 1, '미확인 문장', '별 수집 <세 번>');
      s.put(row++, c + 1, '저강도 유산소(' + (d % 2 ? '권장사항' : '필수') + ')', '구름을 따라 이동');
      s.put(row, c + 1, 'Notes', '천천히 & 가볍게');
      s.merge(letters(c + 2) + row + ':' + letters(c + 7) + row);
      row += 1 + (d + variant) % 3;
    }
  }
  return s.xml();
}

function homeSheet(variant: number) {
  const s = sheetBuilder();
  s.put(1, 1, '이름', 'OMIT-NAME', '프로그램', 'OMIT-CHOICE');
  s.put(2, 1, '목표', '달에 닿기', '영양 목표', '은하수 한 잔');
  if (variant % 2) {
    s.put(3, 1, '1RM', 'Squat', 'Bench Press', 'Deadlift');
    s.put(4, 2, 11.5, '22 kg', 33);
  } else {
    s.put(3, 1, '1RM');
    s.put(4, 1, '스쿼트', 11.5);
    s.put(5, 1, '벤치프레스', '22 kg');
    s.put(6, 1, '데드리프트', 33);
  }
  s.put(8, 1, '날짜', '체중(kg)', '수면', '영양', '동기부여', '자신감', '스트레스', '피로도');
  const epoch = variant === 3 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  s.put(9, 1, (options.importedAt - epoch) / 86400000, 71.25, 1, 2, 3, 4, 5, 10);
  s.put(10, 1, '2026. 1. 3.', undefined, 6, 20, 1.5);
  s.put(11, 1, '2026-02-30', 12, 1);
  s.put(12, 1, '2026-01-04');
  return s.xml();
}

export type Parts = Record<string, string>;
export function makeParts(variant = 0): Parts {
  const names = ['Home', variant % 2 ? '프로그램' : '프로그램1', '프로그램2', '프로그램3', '운동 종류', 'RPE Chart'];
  const files = ['info', 'alpha', 'beta', 'gamma', 'extras', 'chart'];
  const parts: Parts = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      files.map(name => '<Override PartName="/xl/worksheets/' + name +
        '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
      '</Types>',
    '_rels/.rels': '<Relationships xmlns="' + relRoot + '"><Relationship Id="main" Type="' + rel +
      '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': xmlHead + '<workbook xmlns="' + ns + '" xmlns:rel="' + rel + '">' +
      (variant === 3 ? '<workbookPr date1904="1"/>' : '') + '<sheets>' +
      names.map((name, i) => '<sheet name="' + name + '" sheetId="' + (i + 1) + '" rel:id="rel' + i + '"/>').join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + relRoot + '">' +
      files.map((file, i) => '<Relationship Id="rel' + i + '" Type="' + rel + '/worksheet" Target="' +
        (i % 2 ? '/xl/' : './') + 'worksheets/' + file + '.xml"/>').reverse().join('') +
      '<Relationship Id="shared" Type="' + rel + '/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
    'xl/sharedStrings.xml': xmlHead + '<sst xmlns="' + ns + '"><si><r><t>달</t></r><r><t>빛 &amp; 나선</t></r>' +
      '<rPh sb="1" eb="2"><t>OMIT-PHONETIC</t></rPh></si><si><t>Exercise</t></si></sst>',
    'xl/worksheets/info.xml': homeSheet(variant),
    'xl/worksheets/extras.xml': sheetBuilder().xml(),
    'xl/worksheets/chart.xml': sheetBuilder().xml(),
  };
  for (let i = 1; i <= 3; i++) parts['xl/worksheets/' + files[i] + '.xml'] = programSheet(i, variant);
  return parts;
}
export const archive = (parts: Parts, level: 0|6 = 6) => zipSync(Object.fromEntries(
  Object.entries(parts).map(([name, value]) => [name, strToU8(value)])), { level });
