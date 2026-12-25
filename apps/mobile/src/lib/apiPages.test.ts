import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './auth') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const accessToken = async () => "token"; export const refreshedToken = async () => null;') };
    if (specifier === './env') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const apiBase = "http://api.test"; export const env = { supabaseUrl: "", supabaseKey: "" };') };
    try {
      return next(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.')) throw error;
      return next(specifier + '.ts', context);
    }
  },
});

test('finished tasks past the 5,000th are read too: straight from the table, or as before when that is refused', async (t) => {
  const { api } = await import('./api.ts');
  const total = 5_123;
  let refuse = false, asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname, searchParams: query } = new URL(url, 'https://preview.invalid');
    asked.push(pathname);
    const offset = Number(query.get('offset'));
    const end = Math.min(total, offset + Number(query.get('limit')));
    const items = Array.from({ length: end - offset }, (_, i) => ({ id: String(offset + i) }));
    if (pathname.startsWith('/rest/v1/')) {
      assert.equal(query.get('completed_at'), 'not.is.null');
      assert.equal(query.get('order'), 'position.asc,id.asc');
      return refuse ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(items));
    }
    assert.equal(query.get('state'), 'completed');
    assert.equal(query.get('include_kind'), 'true');
    return new Response(JSON.stringify({ items, nextOffset: end < total ? end : null }));
  });
  for (const requests of [7, 1 + 52, 52]) {
    asked = [];
    const tasks = await api.completedTasks();
    assert.equal(new Set(tasks.map(task => task.id)).size, total);
    assert.equal(asked.length, requests);
    refuse = true; // from here on, and once refused the table is not asked again
  }
});

test('subtasks of many tasks are asked for some at a time, or one by one where the table is refused', async (t) => {
  // A module of its own: the test above leaves the other one with its tables refused.
  const { accountApi } = await import('./api.ts?own') as typeof import('./api.ts');
  const parents = Array.from({ length: 60 }, (_, i) => 'p' + i);
  let refuse = false, asked = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname, searchParams: query } = new URL(url, 'https://preview.invalid');
    const of = query.get('parent_task_id')!;
    asked++;
    if (pathname.startsWith('/rest/v1/')) {
      if (refuse) return new Response('{}', { status: 400 });
      return new Response(JSON.stringify(of.slice(4, -1).split(',').map(id => ({ id: 'under ' + id }))));
    }
    assert.equal(query.get('state'), null);
    return new Response(JSON.stringify({ items: [{ id: 'under ' + of }], nextOffset: null }));
  });
  for (const requests of [2, 1 + 60]) {
    asked = 0;
    const found = await accountApi('u').subtasks(parents);
    assert.deepEqual([found.map(task => task.id), asked], [parents.map(id => 'under ' + id), requests]);
    refuse = true;
  }
});
