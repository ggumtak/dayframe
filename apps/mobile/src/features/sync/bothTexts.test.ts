import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type MistakeStoreState, parseMistakeStoreState } from '../../../../../packages/shared/diary.ts';
import { saveMistakeField } from '../diary/model.ts';
import { parseInsights } from '../insights/model.ts';
import { mergeQuotes } from './bothTexts.ts';
import { type Json, mergeRecord } from './records.ts';

const lines = (...text: string[]) => text.join('\n');
const NOW = '2026-12-25T00:00:00.000Z', LATER = '2026-12-25T01:00:00.000Z';
const insightsKey = 'dayframe-insights-v1', mistakesKey = 'dayframe-mistake-notes-v1', habitsKey = 'dayframe-habit-meta-v1',
  templatesKey = 'dayframe-checklist-templates';
type Row = { [key: string]: Json };
type State = { entries: Row[]; reviews: { [week: string]: Row } };

const insight = (text: string, more: Row = {}): Row => ({ id: 'i', kind: 'resolve', text, createdAt: NOW, ...more });
const entry = (more: Row = {}): Row => ({
  id: 'm', date: '2026-12-22', weekSaturday: '2026-12-26', rawText: '늦잠', aiStatus: 'pending', aiSummary: null, aiCategory: null,
  aiOrder: null, aiRepeated: false, aiRepeatNote: null, aiOrganizedAt: null, fixPlan: '', reviewed: false, createdAt: NOW, updatedAt: NOW, ...more,
});
const week = (weeklyCommitment: string): Row => ({ weekSaturday: '2026-12-26', weeklyInsight: null, weeklyCommitment, organizedAt: null, updatedAt: NOW });
const mistakes = (item: Row | null, promise?: string): Json => ({
  entries: item ? [item] : [], reviews: promise === undefined ? {} : { '2026-12-26': week(promise) },
});

/** Each of the texts, as one record with it in place and the way back. */
const fields: { name: string; key: string; put: (text: string) => Json; get: (value: Json) => string; join?: string; needed?: true }[] = [
  { name: 'insight', key: insightsKey, put: text => [insight(text)], get: value => String((value as Row[])[0].text), needed: true },
  { name: 'mistake', key: mistakesKey, put: text => mistakes(entry({ rawText: text })), get: value => String((value as State).entries[0].rawText), needed: true },
  { name: 'fix plan', key: mistakesKey, put: text => mistakes(entry({ fixPlan: text })), get: value => String((value as State).entries[0].fixPlan) },
  { name: 'promise', key: mistakesKey, put: text => mistakes(null, text), get: value => String((value as State).reviews['2026-12-26'].weeklyCommitment) },
  { name: 'template', key: templatesKey, put: text => [{ id: 't', title: '출장', icon: 'sun', items: ['충전기'], ...(text ? { notes: text } : {}) }],
    get: value => String((value as Row[])[0].notes ?? '') },
  { name: 'quote', key: habitsKey, put: text => ({ h: { emoji: '📚', ...(text ? { quote: text } : {}) } }),
    get: value => String((value as { h: Row }).h.quote ?? ''), join: ' / ' },
];

for (const { name, key, put, get, join = '\n', needed } of fields) test(name + ' · both texts stay, once each, and the result settles', () => {
  const both = (base: string | null, mine: string, theirs: string) => {
    const merged = mergeRecord(key, base === null ? null : put(base), put(mine), put(theirs));
    // Whoever takes this in next, and a merge made again after a lost reply.
    assert.deepEqual(mergeRecord(key, put(theirs), put(theirs), merged), merged);
    assert.deepEqual(mergeRecord(key, base === null ? null : put(base), merged, merged), merged);
    assert.equal(get(mergeRecord(key, base === null ? null : put(base), put(mine), merged)), get(merged));
    return get(merged);
  };
  assert.equal(both('약속', '약속 3시', '약속 강남'), ['약속 3시', '약속 강남'].join(join));
  assert.equal(both('약속', '약속 3시', '약속'), '약속 3시');
  assert.equal(both('약속', '약속', '약속 강남'), '약속 강남');
  assert.equal(both('약속', '같은 글', '같은 글'), '같은 글');
  const three = ['가', '나', '다'];
  assert.equal(both(three.join(join), ['가', '나', '다 끝'].join(join), ['가 앞', '나', '다'].join(join)), ['가 앞', '나', '다 끝'].join(join));
  // No text both have seen. A line removed on one side comes back, which loses less than leaving out one that was written.
  assert.equal(both(null, '여기', '저기'), ['여기', '저기'].join(join));
  assert.equal(both(null, ['여기', '저기'].join(join), '저기'), ['여기', '저기'].join(join));
  assert.equal(both(null, '가', three.join(join)), three.join(join));
  // Each removed what the other kept.
  assert.equal(get(mergeRecord(key, put(['가', '나'].join(join)), put('가'), put('나'))), ['가', '나'].join(join));
  if (needed) return;
  assert.equal(both('약속', '', '약속 강남'), '약속 강남');
  assert.equal(both('약속', '약속 강남', ''), '약속 강남');
  assert.equal(both('약속', '', '약속'), '');
  assert.equal(both(null, '', '저기'), '저기');
  assert.equal(both(null, '여기', ''), '여기');
});

test('spaces around a line stay, so the next merge knows the line again', () => {
  const key = 'dayframe-insights-v1';
  const put = (text: string) => [{ id: 'a', kind: 'insight', text, createdAt: '2026-12-22T00:00:00.000Z' }];
  assert.deepEqual(mergeRecord(key, put('가'), put('  나 '), put('가\n다 ')), put('  나 \n다 '));
});

test('line ends of Windows make no second copy of a line', () => {
  for (const { key, put, get } of fields.slice(0, 5)) {
    assert.equal(get(mergeRecord(key, put('가\r\n나'), put('가\r\n나\r\n다'), put('가\n나\n라'))), lines('가', '나', '다', '라'));
    assert.equal(get(mergeRecord(key, put('가'), put('가\r\n나'), put('가'))), '가\r\n나', 'one side\'s text stays as it is');
  }
});

test('a deleted entry comes back with the text written into it meanwhile, and an untouched one stays deleted', () => {
  const old = insight('처음'), edited = insight('고친 글');
  for (const [mine, theirs] of [[[edited], []], [[], [edited]]]) assert.deepEqual(mergeRecord(insightsKey, [old], mine, theirs), [edited]);
  assert.deepEqual(mergeRecord(insightsKey, [old], [], [old]), []);
  const plan = entry({ fixPlan: '알람' });
  assert.deepEqual(mergeRecord(mistakesKey, mistakes(entry()), mistakes(null), mistakes(plan)), mistakes(plan));
});

test('names, kinds and other short fields still take one side', () => {
  const template = (title: string, notes: string) => [{ id: 't', title, icon: 'sun', items: [], notes }];
  assert.deepEqual(mergeRecord(templatesKey, template('출장', ''), template('출장 A', '가'), template('출장 B', '나')), template('출장 A', lines('가', '나')));
  assert.deepEqual(mergeRecord(habitsKey, { h: { emoji: '1', quote: 'x' } }, { h: { emoji: '2', quote: 'x' } }, { h: { emoji: '3', quote: 'y' } }),
    { h: { emoji: '2', quote: 'y' } });
  const project = 'dayframe-project-meta-v1';
  assert.deepEqual(mergeRecord(project, { p: { quote: 'a' } }, { p: { quote: 'b' } }, { p: { quote: 'c' } }), { p: { quote: 'b' } });
});

test('a mistake written on by both is organized anew, not shown with what the AI made of one text', () => {
  const base = mistakes(entry());
  const mine = mistakes(entry({ rawText: '늦잠 A' })), theirs = mistakes(entry({ rawText: '늦잠 B', aiStatus: 'done', aiSummary: 'B', aiRawPart: 'B' }));
  for (const merged of [mergeRecord(mistakesKey, base, mine, theirs), mergeRecord(mistakesKey, base, theirs, mine)] as State[]) {
    assert.equal(merged.entries.length, 1);
    assert.equal(merged.entries[0].aiStatus, 'pending');
    assert.ok(!('aiRawPart' in merged.entries[0]));
  }
});

test('texts too long together are not cut: the synced one stays and the other gets an entry of its own', () => {
  const a = '가'.repeat(1500), b = '나'.repeat(1500);
  const list = mergeRecord(insightsKey, [insight('')], [insight(a)], [insight(b, { pinned: true })]) as Row[];
  assert.deepEqual(list.map(({ text, kind }) => [text, kind]), [[b, 'resolve'], [a, 'resolve']]);
  assert.equal(list[0].id, 'i');
  assert.equal(new Set(list.map(({ id }) => id)).size, 2);
  assert.deepEqual(parseInsights(JSON.stringify(list)), list);
  // Merged once more from the same start, it is the same entry.
  assert.deepEqual(mergeRecord(insightsKey, [insight('')], list, [insight(b, { pinned: true })]), list);
  assert.equal((mergeRecord(insightsKey, [insight('')], [insight(a)], list) as Row[]).length, 2);

  const from = mistakes(entry({ aiSummary: '요약', taskId: '00000000-0000-4000-8000-000000000000' }), '');
  const change = (state: Json, text: Row, promise: string) => mistakes({ ...(state as State).entries[0], ...text }, promise);
  const merged = mergeRecord(mistakesKey, from, change(from, { rawText: a, fixPlan: a }, a), change(from, { rawText: b, fixPlan: b }, b)) as State;
  assert.deepEqual(merged.entries.map(({ rawText, fixPlan }) => [rawText, fixPlan]), [[b, b], [a, a], [a, '']]);
  assert.equal(merged.reviews['2026-12-26'].weeklyCommitment, b);
  assert.equal(merged.entries[1].aiSummary, null);
  assert.ok(!('taskId' in merged.entries[1]));
  // What every version reads back, the released ones cut at the limit, is all of it.
  assert.deepEqual(JSON.parse(JSON.stringify(parseMistakeStoreState(JSON.stringify(merged)))), merged);

  const plans = mergeRecord(mistakesKey, mistakes(entry()), mistakes(entry({ fixPlan: a })), mistakes(entry({ fixPlan: b }))) as State;
  assert.deepEqual(plans.entries.map(({ rawText, fixPlan }) => [rawText, fixPlan]), [['늦잠', b], ['늦잠', a]]);
  // A 응원 문구 has no limit where it is kept.
  assert.equal((mergeRecord(habitsKey, {}, { h: { quote: a } }, { h: { quote: b } }) as { h: Row }).h.quote, a + ' / ' + b);
});

test('a field that saves itself keeps what another device wrote while it was typed in', () => {
  const start = mistakes(entry({ fixPlan: '알람' }), '일찍') as unknown as MistakeStoreState;
  const elsewhere = mistakes(entry({ fixPlan: lines('알람', '물') }), lines('일찍', '산책')) as unknown as MistakeStoreState;
  const plan = (state: MistakeStoreState, text: string, from: string) => saveMistakeField(state, { id: 'm' }, text, from, LATER).state;
  const promise = (state: MistakeStoreState, text: string, from: string) => saveMistakeField(state, { week: '2026-12-26' }, text, from, LATER).state;
  assert.equal(plan(start, '알람 두 개\n', '알람').entries[0].fixPlan, '알람 두 개\n', 'nothing came: as it was typed');
  assert.equal(plan(start, '', '알람').entries[0].fixPlan, '');
  let state = plan(elsewhere, '알람 두 개', '알람');
  assert.equal(state.entries[0].fixPlan, lines('알람 두 개', '물'));
  // Typed on before the field showed the other text.
  state = plan(state, '알람 세 개', '알람 두 개');
  assert.equal(state.entries[0].fixPlan, lines('알람 세 개', '물'));
  assert.equal(state.entries[0].updatedAt, LATER);
  assert.equal(promise(elsewhere, '일찍 자기', '일찍').reviews['2026-12-26'].weeklyCommitment, lines('일찍 자기', '산책'));
  assert.equal(promise({ entries: [], reviews: {} }, '새 약속', '').reviews['2026-12-26'].weeklyCommitment, '새 약속');
  assert.equal(plan({ entries: [], reviews: {} }, '글', '').entries.length, 0);
  const long = plan(mistakes(entry({ fixPlan: '나'.repeat(1500) })) as unknown as MistakeStoreState, '가'.repeat(1500), '');
  assert.deepEqual(long.entries.map(({ fixPlan }) => fixPlan[0]), ['나', '가']);
});

test('typing on in a field without room for both texts leaves one more entry, holding the last of it', () => {
  type Store = MistakeStoreState;
  const mine = '가'.repeat(1100), theirs = '나'.repeat(1100), saturday = '2026-12-26';
  const kinds = [
    { field: { id: 'm' }, put: (text: string) => mistakes(entry({ fixPlan: text })), stored: (state: Store) => state.entries[0].fixPlan,
      own: (state: Store) => state.entries.slice(1).map(({ fixPlan }) => fixPlan) },
    { field: { week: saturday }, put: (text: string) => mistakes(null, text), stored: (state: Store) => state.reviews[saturday].weeklyCommitment,
      own: (state: Store) => state.entries.map(({ rawText }) => rawText) },
  ];
  for (const { field, put, stored, own } of kinds) {
    // The other text came with a sync after a pause had saved this one, or right before the first save.
    const synced = mergeRecord(mistakesKey, put(''), put(mine), put(theirs)) as unknown as Store;
    for (const [start, begun] of [[synced, mine], [put(theirs) as unknown as Store, '']] as const) {
      let state = start, from = begun;
      const type = (text: string) => { state = saveMistakeField(state, field, text, from, LATER).state; from = text; };
      for (let i = 0; i < 7; i++) type(mine + ' ' + '다'.repeat(i));
      assert.equal(stored(state), theirs);
      assert.deepEqual(own(state), [from]);
      // Another one comes while this is typed.
      const again = '라'.repeat(1200), before = state;
      state = mergeRecord(mistakesKey, before as unknown as Json, before as unknown as Json, ('id' in field
        ? { ...before, entries: before.entries.map((item, i) => i ? item : { ...item, fixPlan: again }) }
        : { ...before, reviews: { [saturday]: { ...before.reviews[saturday], weeklyCommitment: again } } }) as unknown as Json) as unknown as Store;
      type(mine + ' 끝');
      assert.equal(stored(state), again);
      assert.deepEqual(own(state), [mine + ' 끝']);
      // The same words, too long once more: the entry above says something else by now, so they get one too.
      const more = saveMistakeField(state, field, mine, '', LATER).state;
      assert.deepEqual(own(saveMistakeField(more, field, mine + '.', mine, LATER).state), [mine + ' 끝', mine + '.']);
      // The box emptied: the entry stays, and typing goes on in the field, beside the other text.
      type('');
      assert.deepEqual(own(state), [mine + ' 끝']);
      type('짧게');
      assert.equal(stored(state), lines('짧게', again));
      assert.deepEqual(own(state), [mine + ' 끝']);
    }
  }
});

test('an entry of its own that another device deleted or wrote on while its text is typed', () => {
  type Store = MistakeStoreState;
  const saturday = '2026-12-26', theirs = '나'.repeat(1100), mine = lines('첫 줄', '가'.repeat(1000));
  for (const field of [{ id: 'm' }, { week: saturday }]) {
    const plan = 'id' in field, item = plan ? 'fixPlan' as const : 'rawText' as const;
    const start = (plan ? mistakes(entry({ fixPlan: theirs })) : mistakes(entry(), theirs)) as unknown as Store;
    const stored = (state: Store) => plan ? state.entries[0].fixPlan : state.reviews[saturday].weeklyCommitment;
    const first = saveMistakeField(start, field, mine, '', LATER);
    assert.ok(first.own);
    const change = (more: Partial<Store['entries'][number]>) =>
      ({ ...first.state, entries: first.state.entries.map(row => row.id === first.own ? { ...row, ...more } : row) });
    const text = (state: Store, id = first.own) => state.entries.find(row => row.id === id)?.[item];

    // Emptying the box leaves the entry as the other device made it.
    const done = change(plan ? { rawText: '다른 폰에서 고친 글', reviewed: true } : { fixPlan: '일찍 자기', taskId: 't', reviewed: true });
    assert.deepEqual(saveMistakeField(done, field, '', mine, LATER, first.own), { state: done });
    assert.deepEqual(saveMistakeField(done, field, '', mine, LATER), { state: done });

    // Written on there: both stay in it, and so does what is typed next.
    let next = saveMistakeField(change({ [item]: mine + '\n다른 폰' }), field, mine + '\n둘째 줄', mine, LATER, first.own);
    assert.equal(next.own, first.own);
    next = saveMistakeField(next.state, field, mine + '\n둘째 줄\n셋째 줄', mine + '\n둘째 줄', LATER, next.own);
    assert.equal(text(next.state), lines(mine, '둘째 줄', '셋째 줄', '다른 폰'));
    assert.equal(next.state.entries.length, first.state.entries.length);
    assert.equal(stored(next.state), theirs);

    // Too much for that one too: this device's text moves to one more, and stays there.
    next = saveMistakeField(change({ [item]: '라'.repeat(1500) }), field, mine + '!', mine, LATER, first.own);
    assert.equal(text(next.state), '라'.repeat(1500));
    next = saveMistakeField(next.state, field, mine + '!!', mine + '!', LATER, next.own);
    assert.equal(text(next.state, next.own), mine + '!!');
    assert.equal(next.state.entries.length, first.state.entries.length + 1);

    // Deleted there: the whole text gets one again, or its place beside a text that is short by now.
    const gone = { ...first.state, entries: first.state.entries.filter(row => row.id !== first.own) };
    next = saveMistakeField(gone, field, mine + '\n둘째 줄', mine, LATER, first.own);
    assert.equal(text(next.state, next.own), mine + '\n둘째 줄');
    assert.equal(stored(next.state), theirs);
    const short = (plan ? mistakes(entry({ fixPlan: '짧은 글' })) : mistakes(entry(), '짧은 글')) as unknown as Store;
    next = saveMistakeField(short, field, mine + '\n둘째 줄', mine, LATER, first.own);
    assert.equal(stored(next.state), lines(mine, '둘째 줄', '짧은 글'));
    assert.equal(next.own, undefined);
  }
});

test('an emptied box keeps an entry that holds this device\'s only copy of more than its text', () => {
  const a = '가'.repeat(1500), b = '나'.repeat(1500);
  const state = mergeRecord(mistakesKey, mistakes(entry()), mistakes(entry({ rawText: a, fixPlan: a })), mistakes(entry({ rawText: b, fixPlan: b }))) as unknown as MistakeStoreState;
  assert.equal(saveMistakeField(state, { id: 'm' }, '', a, LATER).state, state);
});

test('damaged rows beside a promise too long for both', () => {
  const a = '가'.repeat(1500), b = '나'.repeat(1500);
  const state = (promise: string, saturday = '2026-12-26'): Json => ({ entries: [null, 3, entry()], reviews: { [saturday]: week(promise), x: null } });
  const merged = mergeRecord(mistakesKey, state(''), state(a), state(b)) as State;
  assert.deepEqual(merged.entries.slice(0, 3), [null, 3, entry()]);
  assert.equal(merged.entries[3].rawText, a);
  assert.equal(merged.reviews['2026-12-26'].weeklyCommitment, b);
  // No entry can be dated so. This device's text stays.
  assert.equal((mergeRecord(mistakesKey, state('', '언젠가'), state(a, '언젠가'), state(b, '언젠가')) as State).reviews['언젠가'].weeklyCommitment, a);
});

test('an entry the AI split off is not taken for the one a long text got', () => {
  const state = { entries: [entry({ fixPlan: '다른 글' }), entry({ id: 'm~2', fixPlan: '알람' })], reviews: {} } as unknown as MistakeStoreState;
  assert.deepEqual(saveMistakeField(state, { id: 'm' }, '알람 두 개', '알람', LATER).state.entries.map(({ fixPlan }) => fixPlan),
    [lines('알람 두 개', '다른 글'), '알람']);
});

test('rows without an id, or with the same one, never get each other\'s text', () => {
  const row = (text: string, id?: string): Row => ({ ...(id ? { id } : {}), kind: 'insight', text, createdAt: NOW });
  const mine = [row('P'), row('Q'), row('A', 'i'), row('X', 'd'), row('Y', 'd')];
  const merged = mergeRecord(insightsKey, [row('0', 'i')], mine, [row('R'), row('B', 'i'), row('Z', 'd')]);
  assert.deepEqual(merged, [row('P'), row('Q'), row(lines('A', 'B'), 'i'), row('X', 'd'), row('Y', 'd')]);
});

test('the 응원 문구 sheet: opened, changed elsewhere, then saved', () => {
  assert.equal(mergeQuotes('천천히', '천천히', '꾸준히'), '꾸준히', 'only the icon was changed here');
  assert.equal(mergeQuotes('천천히', '한 번 더', '꾸준히'), '한 번 더 / 꾸준히');
  assert.equal(mergeQuotes('한 번 더 / 꾸준히', '한 번 더', '한 번 더 / 꾸준히'), '한 번 더');
  assert.equal(mergeQuotes('천천히', '', '천천히'), '');
});

test('years of records merge without a pause', () => {
  const count = 5000;
  const many = (at: number, text: string): Json => ({ reviews: {}, entries: Array.from({ length: count }, (_, i) =>
    entry({ id: 'm' + i, rawText: i === at ? text : '실수 ' + i, fixPlan: '다음엔 이렇게 '.repeat(5) })) });
  const base = many(-1, ''), mine = many(count - 1, '여기'), theirs = many(count - 1, '저기');
  const started = performance.now();
  const merged = mergeRecord(mistakesKey, base, mine, theirs) as State;
  assert.ok(performance.now() - started < 1000);
  assert.equal(merged.entries.at(-1)!.rawText, lines('여기', '저기'));
});
