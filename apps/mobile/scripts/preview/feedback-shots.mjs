import assert from 'node:assert/strict';
import { saveKey } from './ai-shots.mjs';
import { USER_ID } from './fixtures.mjs';
import { largeText, pickSlot, releases, rpc } from './record-preview.mjs';
import { discard, restore, show, title, todayTitle } from '../../src/features/planning/feedbackCopy.ts';
import { planningOpen } from '../../src/features/planning/copy.ts';
import { feedbackDomain } from '../../../../packages/shared/scheduleFeedback.ts';

const store = 'account-sync/local/' + USER_ID + '/' + feedbackDomain;
const evening = '자기 전 계획 검토 및 짜기';
const id = '00000000-0000-4000-8005-000000000004';
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  ['local/planning-extras-v1/' + USER_ID + '/dayframe-planning-bindings-v1']: JSON.stringify({
    version: 1, revision: 1, base: { version: 1, morningHabitId: null, eveningHabitId: id },
  }),
};

// Test-only commit probe. Identify by props so the production minifier can rename components.
function instrument() {
  const counts = window.commits = { today: 0, list: 0, editor: 0 };
  let previous = new Map();
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {},
    onCommitFiberRoot(_id, root) {
      const next = new Map();
      function count(kind, fiber) {
        const prev = previous.get(kind);
        if (!prev || (prev !== fiber && (fiber.flags & 1))) counts[kind]++;
        next.set(kind, fiber);
      }
      function walk(first) {
        for (let f = first; f; f = f.sibling) {
          const p = f.memoizedProps;
          if (p && typeof f.type === 'function') {
            // Today's immediate child is TaskSelectionContext.Provider, wrapping Screen and RoutineBar.
            if (f.child?.memoizedProps?.children?.props?.children?.[0]?.props?.renderToday) count('today', f);
            if (p.model && (p.entries || p.variant === 'today' || p.groups) && p.onStartSelect) count('list', f);
            if (p.owner && p.date && p.inset) count('editor', f);
          }
          if (f.child) walk(f.child);
        }
      }
      walk(root.current);
      if (next.has('editor')) previous = next;
    },
  };
}

const field = page => page.getByLabel(title, { exact: true }).last();
/** Unfolds the field: from its line under the list once the day is over or something is written, else from ⋯. */
const openField = async page => {
  if (await page.locator('textarea[aria-label="' + title + '"]').count()) return;
  const line = page.getByRole('button', { name: new RegExp('^(' + title + '|' + todayTitle + ')$') });
  if (!await line.count()) await page.getByLabel('더 보기', { exact: true }).last().click({ timeout: 3000 });
  await line.last().click({ timeout: 3000 });
  await page.locator('textarea[aria-label="' + title + '"]').waitFor({ timeout: 3000 });
};
const reveal = page => field(page).evaluate(el => el.scrollIntoView({ block: 'center' }));

const long = '오전에 중요한 일을 먼저 끝내니 마음이 가벼웠어요. 오후엔 회의가 길어져 산책을 못 했어요.\n내일은 약속 사이에 20분씩 여유를 두고 싶어요. '.repeat(5);
const checkFilters = async page => {
  for (const name of ['오전', '오후', '저녁', '전체']) {
    await pickSlot(name)(page);
    assert.equal(await field(page).count(), 1);
  }
  await reveal(page);
};
const type = async page => {
  const el = field(page);
  await el.click();
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => window.commits);
  const ten = '가나다라마바사아자차';
  for (const char of ten) await page.keyboard.insertText(char);
  await page.waitForTimeout(750);
  assert.equal(await el.inputValue(), ten);
  const after = await page.evaluate(() => window.commits);
  console.log('10 characters', { before, after });
  assert.ok(before.list && before.today && before.editor);
  assert.equal(after.today, before.today);
  assert.equal(after.list, before.list);
  assert.ok(after.editor > before.editor);
  await reveal(page);
};

const cards = [360, 320].map(width => ({
  name: 'feedback-' + width, path: '/', storage, viewport: { width, height: 800 }, deviceScaleFactor: 1,
  prepare(db) { db.habits.find(h => h.id === id).name = evening; },
  initScript: rpc + releases + (width === 320 ? largeText : '') + ';(' + instrument.toString() + ')();',
  steps: [
    { measure: openField }, { measure: checkFilters }, { snap: 'empty' }, { measure: type }, { snap: 'editing' },
    { measure: async page => {
      await field(page).fill(long);
      await field(page).blur();
      await field(page).evaluate(el => { el.scrollTop = 0; });
      await reveal(page);
    } }, { snap: 'long' },
    { click: { label: planningOpen(evening) } },
    { measure: async page => {
      assert.equal(await field(page).inputValue(), long);
      const changed = '내일은 20분씩 쉴래요.';
      await field(page).fill(changed);
      await field(page).blur();
      // Rewriting the same day on one phone leaves the new text and nothing else.
      await page.waitForTimeout(400);
      assert.deepEqual(Object.values(await readMap(page)), [{ content: changed }]);
      await field(page).evaluate(el => { el.scrollTop = 0; });
    } },
  ],
}));

const readMap = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}'), store);
const readSaved = async page => Object.values(await readMap(page)).map(entry => entry.content);

// Hold the initial empty-cache request and its retry across a composing session.
function holdTasks() {
  const original = window.fetch.bind(window);
  window.fetch = (url, options) => {
    // The app reads the table first and asks the endpoint once that is refused.
    if (/\/tasks_with_kind\?.*completed_at=is\.null/.test(String(url))) return Promise.resolve(Response.json({ message: 'preview' }, { status: 400 }));
    if (!String(url).includes('/tasks?') || !String(url).includes('state=open')) return original(url, options);
    return new Promise(resolve => {
      window.finishTasks = ok => {
        delete window.finishTasks;
        resolve(ok ? original(url, options) : Response.json({ error: { code: 'BAD_REQUEST', message: 'preview' } }, { status: 400 }));
      };
    });
  };
}

const privateStorage = { ...storage, [store]: JSON.stringify(Object.fromEntries([-2, -1, 0, 1].map(offset => {
  const date = new Date(Date.now() + 86400000 * offset).toISOString().slice(0, 10);
  return [date, { content: 'fixture-feedback-' + date, otherTexts: ['fixture-alternate'] }];
}))) };

// Inspect the actual serialized message that goes to the harness's mock endpoint.
const verifyPrompt = (button, count) => ({ measure: async page => {
  const [request] = await Promise.all([
    page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/v1/messages'), { timeout: 6000 }),
    page.getByLabel(button, { exact: true }).last().click({ timeout: 4000 }),
  ]);
  const body = request.postData();
  assert.equal(body.split('fixture-feedback-').length - 1, count);
  assert.doesNotMatch(body, /fixture-alternate|fixture-private-reply/);
} });
const ask = (value, share = false, count = 0) => [
  { fill: { label: '자유 대화 메시지', value } },
  ...(share ? [{ click: { label: '이번 요청에만 일기와 일정 돌아보기 포함' } }] : []),
  verifyPrompt('보내기', count),
];

// Simulate the foreground clock tick without waiting overnight.
function clockTick() {
  const interval = window.setInterval;
  const ticks = [];
  window.setInterval = (fn, ms, ...args) => {
    if (ms === 15000) ticks.push(fn);
    return interval(fn, ms, ...args);
  };
  window.advance = () => {
    const tomorrow = Date.now() + 86400000;
    Date.now = () => tomorrow;
    for (const tick of ticks) tick();
  };
}

const rollover = [false, true].map(past => ({
  name: past ? 'feedback-rollover-past' : 'feedback-rollover', path: '/', storage,
  initScript: rpc + releases + ';(' + clockTick.toString() + ')();',
  steps: [{ measure: async page => {
    const input = field(page);
    if (past) {
      await page.keyboard.press('ArrowLeft');
      await page.getByLabel('오늘로 돌아가기').first().waitFor({ timeout: 3000 });
    }
    await openField(page);
    await input.fill('ㅎ');
    await input.evaluate(el => {
      window.composing = el;
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      window.advance();
    });
    await page.waitForTimeout(400);
    assert.ok(await input.evaluate(el => el === window.composing && el === document.activeElement && el.value === 'ㅎ'));
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    await input.fill('한글');
    await input.blur();
    await page.waitForFunction(() => !window.composing.isConnected, undefined, { timeout: 3000 });
    // The new day starts folded, and its field is empty.
    await page.waitForTimeout(400);
    await openField(page);
    assert.equal(await input.inputValue(), '');
    assert.deepEqual(await readSaved(page), ['한글']);
  } }],
}));

export default [...cards, ...rollover, {
  name: 'feedback-copies', path: '/', storage: privateStorage, viewport: { width: 360, height: 800 }, deviceScaleFactor: 1,
  initScript: rpc + releases,
  steps: [{ measure: async page => {
    await page.keyboard.press('ArrowLeft');
    await page.getByLabel('오늘로 돌아가기').first().waitFor({ timeout: 3000 });
    await openField(page);
    await page.getByText(show(1), { exact: true }).last().click();
    await reveal(page);
  } }, { snap: 'open' }, { click: { label: restore } }, { measure: async page => {
    const changed = Object.values(await readMap(page)).filter(entry => entry.content === 'fixture-alternate');
    assert.equal(changed.length, 1);
    assert.match(changed[0].otherTexts.join(), /^fixture-feedback-[-\d]+$/);
  } }, { measure: page => page.getByText(discard, { exact: true }).filter({ visible: true }).last().click({ timeout: 5000 }) }, { measure: async page => {
    assert.ok(Object.values(await readMap(page)).some(entry => entry.content === 'fixture-alternate' && !entry.otherTexts));
  } }],
}, {
  name: 'feedback-unicode', path: '/', storage, initScript: rpc + releases,
  steps: [{ measure: async page => {
    await openField(page);
    const input = field(page);
    assert.equal(await input.getAttribute('maxlength'), null);
    const full = '🌙'.repeat(2000);
    await input.click();
    await page.keyboard.insertText(full);
    await input.blur();
    await page.waitForTimeout(250);
    assert.deepEqual(await readSaved(page), [full]);
    // Longer than an assistant may write: her own text is still saved whole, with no warning.
    const original = '🌙' + '한'.repeat(2300) + '!';
    await input.fill(original);
    await input.blur();
    await input.focus();
    await input.evaluate(el => el.setSelectionRange(0, 2));
    await page.keyboard.insertText('ab');
    await input.blur();
    await page.waitForTimeout(400);
    assert.equal(await input.inputValue(), 'ab' + original.slice(2));
    assert.deepEqual(await readSaved(page), ['ab' + original.slice(2)]);
    await page.reload();
    await page.getByRole('button', { name: todayTitle, exact: true }).waitFor({ timeout: 10000 });
    await openField(page);
    await field(page).waitFor({ timeout: 10000 });
    await page.waitForFunction(start => document.activeElement && [...document.querySelectorAll('textarea')].some(el => el.value.startsWith(start)), 'ab한');
    assert.equal(await field(page).inputValue(), 'ab' + original.slice(2));
    await reveal(page);
  } }],
}, {
  name: 'feedback-clear', path: '/assistant', storage: privateStorage, initScript: rpc + releases,
  steps: [...saveKey(), { click: { label: '자유 대화' } }, ...ask('오늘 스케줄 피드백 지워 줘', true, 2),
    { click: { label: '선택한 1개 삭제 확인' } }, { snap: 'confirmation' },
    { measure: async page => {
      assert.ok((await readSaved(page)).every(Boolean));
      await page.getByText(/\d{4}-\d{2}-\d{2} 기록 삭제.*‘다른 기록’에 남아요/).first().waitFor({ timeout: 3000 });
      assert.equal(await page.getByText(/기록 삭제.*되돌릴 수 없어요/).count(), 0);
    } },
    { click: { label: '삭제' } },
    { measure: async page => {
      const [cleared] = Object.values(await readMap(page)).filter(entry => !entry.content);
      assert.match(cleared.otherTexts.join(), /^fixture-alternate,fixture-feedback-[-\d]+$/);
    } }],
}, {
  name: 'feedback-replace', path: '/assistant', storage: privateStorage, viewport: { width: 360, height: 800 }, deviceScaleFactor: 1,
  initScript: rpc + releases,
  steps: [...saveKey(), { click: { label: '자유 대화' } }, ...ask('오늘 스케줄 피드백에 오전 산책을 기록해 줘', true, 2),
    { measure: async page => {
      await page.getByText(/^원래 글은 ‘다른 기록’에 남아요\.\s+오전에 산책했어요\.$/).first().waitFor({ timeout: 3000 });
    } },
    { snap: 'preview' }, { click: { label: '선택한 1개 적용' } },
    { measure: async page => {
      const [replaced] = Object.values(await readMap(page)).filter(entry => entry.content === '오전에 산책했어요.');
      assert.match(replaced.otherTexts.join(), /^fixture-alternate,fixture-feedback-[-\d]+$/);
    } }],
}, {
  name: 'feedback-ask-sharing', path: '/assistant', storage: privateStorage, initScript: rpc + releases,
  steps: [...saveKey(), { click: { label: '자유 대화' } },
    ...ask('plant care'), ...ask('plant care', true), ...ask('코드 리뷰'), ...ask('코드 리뷰', true), ...ask('코드에 피드백 줘', true), ...ask('오늘 일기를 편지 초안으로 바꿔 줘', true), ...ask('내일 계획'), ...ask('내일 계획', true, 2),
    ...ask('응 그대로 해 줘'), ...ask('응 그대로 해 줘', true, 2)],
}, {
  name: 'feedback-plan-sharing', path: '/assistant', storage: privateStorage, initScript: rpc + releases,
  steps: [...saveKey(), { click: { label: 'AI 하루 계획' } }, { click: { text: '내일 ·' } },
    { click: { label: '이번 요청에만 일정 돌아보기 포함' } }, { snap: 'attached' }, verifyPrompt('내일 계획 세우기', 2), verifyPrompt('다시 만들기', 0)],
}, {
  name: 'feedback-task-retry', path: '/', storage, viewport: { width: 360, height: 800 }, deviceScaleFactor: 1,
  initScript: rpc + releases + ';(' + holdTasks.toString() + ')();',
  steps: [{ measure: async page => {
    await openField(page);
    const input = field(page);
    await input.fill('ㅎ');
    await input.evaluate(el => {
      window.composing = el;
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      window.finishTasks(false);
    });
    const sameInput = async () => assert.ok(await input.evaluate(el =>
      el === window.composing && el === document.activeElement && el.value === 'ㅎ'));
    const retry = page.getByText('다시 시도', { exact: true }).first();
    await retry.waitFor({ timeout: 5000 });
    await sameInput();
    await retry.evaluate(el => el.click());
    await page.waitForFunction(() => !!window.finishTasks);
    await retry.waitFor({ state: 'hidden' });
    await sameInput();
    await page.evaluate(() => window.finishTasks(true));
    await page.getByText('우유랑 계란 사기', { exact: true }).first().waitFor({ timeout: 5000 });
    await sameInput();
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  } }],
}, {
  name: 'feedback-recovery', path: '/', storage, viewport: { width: 360, height: 800 }, deviceScaleFactor: 1,
  initScript: rpc + releases,
  steps: [
    { measure: openField },
    { measure: async page => {
      await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.endsWith('/dayframe-schedule-feedback-v1')) throw new Error('disk full');
          return set.call(this, key, value);
        };
        window.restoreDisk = () => { Storage.prototype.setItem = set; };
      });
      await field(page).fill('오후엔 쉬었어요.');
      await field(page).blur();
      await reveal(page);
    } },
    { expectText: '기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.' }, { snap: 'failed' },
    { measure: async page => {
      assert.deepEqual(await readSaved(page), []);
      assert.equal(await field(page).inputValue(), '오후엔 쉬었어요.');
      await page.evaluate(() => window.restoreDisk());
      // The next save or sync writes what is still only in memory.
      await field(page).fill('오후엔 쉬었어요. 산책도 했어요.');
      await field(page).blur();
      await page.waitForTimeout(400);
    } },
    { measure: async page => {
      assert.deepEqual(await readMap(page).then(Object.values), [{ content: '오후엔 쉬었어요. 산책도 했어요.' }]);
      await reveal(page);
    } },
  ],
}, {
  name: 'feedback-approval', path: '/assistant', storage, viewport: { width: 360, height: 800 }, deviceScaleFactor: 1,
  initScript: rpc + releases,
  steps: [
    ...saveKey(),
    { click: { label: '자유 대화' } },
    { fill: { label: '자유 대화 메시지', value: '오늘 스케줄 피드백에 오전 산책을 기록해 줘' } },
    { click: { label: '이번 요청에만 일기와 일정 돌아보기 포함' } }, { snap: 'attached' },
    { click: { label: '보내기' } }, { wait: 600 },
    { measure: async page => {
      assert.deepEqual(await readSaved(page), []);
      await page.getByText(/오전에 산책했어요/).first().waitFor({ timeout: 3000 });
    } },
    { snap: 'preview' }, { click: { label: '선택한 1개 적용' } },
    { measure: async page => assert.deepEqual(await readSaved(page), ['오전에 산책했어요.']) },
  ],
}];
