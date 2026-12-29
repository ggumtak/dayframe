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

/** The switch is on screen, so its choice is read. */
const seen = async (choice: Choice) => {
  choice.watchDictation(() => {});
  await new Promise(done => setTimeout(done));
  return choice.dictationAllowed();
};

test('spoken words are sent unless the owner said no', async t => {
  assert.equal(await seen(await start(t, null)), true);
});
test('off stays off', async t => {
  assert.equal(await seen(await start(t, 'false')), false);
});
test('a choice that is not known, cannot be read or makes no sense is a no', async t => {
  assert.equal((await start(t, 'true')).dictationAllowed(), false);
  assert.equal(await seen(await start(t, new Error('disk'))), false);
  assert.equal(await seen(await start(t, 'tru')), false);
});
test('a tap counts at once, also while the old choice is still being read', async t => {
  const choice = await start(t, 'true');
  const reading = seen(choice);
  choice.chooseDictation(false);
  assert.equal(choice.dictationAllowed(), false);
  assert.equal(await reading, false);
  const broken = await start(t, new Error('disk'));
  await seen(broken);
  broken.chooseDictation(true);
  assert.equal(broken.dictationAllowed(), true);
});
