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

test('finished tasks past the 5,000th are read too: the server lists them by position, not by date', async (t) => {
  const { api } = await import('./api.ts');
  const total = 5_123;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const query = new URL(url).searchParams;
    const offset = Number(query.get('offset'));
    const end = Math.min(total, offset + Number(query.get('limit')));
    assert.equal(query.get('state'), 'completed');
    assert.equal(query.get('include_kind'), 'true');
    const items = Array.from({ length: end - offset }, (_, i) => ({ id: String(offset + i) }));
    return new Response(JSON.stringify({ items, nextOffset: end < total ? end : null }));
  });
  const tasks = await api.completedTasks();
  assert.equal(new Set(tasks.map(task => task.id)).size, total);
});
