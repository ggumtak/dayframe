import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

type Choice = typeof import('./dictationChoice');

/** The module as after a start of the app, with this on the disk. */
async function start(t: { after: (run: () => void) => void }, disk: string | null | Error): Promise<Choice> {
  const mocks = new Map([
    ['@/features/sync/storage', `
      export const recordStorage = {
        getItem: async () => { const disk = ${disk instanceof Error ? 'null; throw Error("x")' : JSON.stringify(disk)}; return disk; },
        setItem: async () => {}, removeItem: async () => {},
      };
      export const onRecordChange = () => {};`],
    ['@/lib/toast', 'export const warnLocalWrite = () => {};'],
  ]);
  const stamp = '?' + Math.random();
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier === '@/lib/localStore') return { shortCircuit: true, url: new URL('../../lib/localStore.ts' + stamp, import.meta.url).href };
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  return await import('./dictationChoice.ts' + stamp) as Choice;
}

test('spoken words are sent unless the owner said no', async t => {
  assert.equal(await (await start(t, null)).readDictationChoice(), true);
});
test('off stays off', async t => {
  assert.equal(await (await start(t, 'false')).readDictationChoice(), false);
});
test('a choice that is not known, cannot be read or makes no sense is a no', async t => {
  assert.equal((await start(t, 'true')).dictationAllowed(), false);
  assert.equal(await (await start(t, new Error('disk'))).readDictationChoice(), false);
  assert.equal(await (await start(t, 'tru')).readDictationChoice(), false);
});
test('a tap counts at once, also while the old choice is still being read', async t => {
  const choice = await start(t, 'true');
  const reading = choice.readDictationChoice();
  choice.chooseDictation(false);
  assert.equal(choice.dictationAllowed(), false);
  assert.equal(await reading, false);
  const broken = await start(t, new Error('disk'));
  await broken.readDictationChoice();
  broken.chooseDictation(true);
  assert.equal(broken.dictationAllowed(), true);
});
