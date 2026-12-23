import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('a template saved right after a cold start joins the stored ones and replaces none', async t => {
  const mocks = new Map([
    ['@/features/sync/storage', `
      const old = { id: 'custom-1', title: '캠핑', icon: 'sun', items: ['텐트'], builtin: false };
      export const disk = new Map([['dayframe-checklist-templates', JSON.stringify([old])]]);
      export const recordStorage = {
        getItem: async key => { await new Promise(done => setTimeout(done, 5)); return disk.get(key) ?? null; },
        setItem: async (key, value) => { disk.set(key, value); },
        removeItem: async key => { disk.delete(key); },
      };
      export const onRecordChange = () => {};
    `],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier === '@/lib/localStore') return next(new URL('../../lib/localStore.ts', import.meta.url).href, context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { saveCustomTemplate, deleteCustomTemplate, restoreCustomTemplate } = await import('./templates.ts');
  const { disk } = await import('@/features/sync/storage') as unknown as { disk: Map<string, string> };
  const titles = () => (JSON.parse(disk.get('dayframe-checklist-templates')!) as { title: string }[]).map(item => item.title);

  const created = saveCustomTemplate({ title: '출장', icon: 'check-square', items: ['충전기'] });
  assert.deepEqual(titles(), ['캠핑']);
  await new Promise(done => setTimeout(done, 20));
  assert.deepEqual(titles(), ['출장', '캠핑']);

  deleteCustomTemplate('custom-1');
  assert.deepEqual(titles(), ['출장']);
  restoreCustomTemplate({ id: 'custom-1', title: '캠핑', icon: 'sun', items: ['텐트'] }, 1);
  assert.deepEqual(titles(), ['출장', '캠핑']);
  deleteCustomTemplate(created.id);
  assert.deepEqual(titles(), ['캠핑']);
});
