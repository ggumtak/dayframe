import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createDraftSandbox } from "../packages/mcp-routine-drafts/sandbox.ts";

type Row = { record_key: string; revision: number; payload: unknown };
type Change = { key: string; revision: number; value: unknown };
interface Replica {
  bindRecords(id: string, previous: string | null): Promise<void>;
  detachRecords(previous: string): Promise<void>;
  exchangeRecords(id: string, exchange: (known: Record<string, number>, changes: Change[]) => Promise<Row[]>): Promise<boolean>;
  recordStorage: { getItem(key: string): Promise<string | null>; setItem(key: string, raw: string): Promise<void> };
}

test("the mobile sync loop caches unknown keys without applying them, while isolated drafts leave offline edits alone", async () => {
  const unknown = "dayframe-routine-drafts-v1";
  // Use the actual sync loop with a fake disk. Only the final hypothetical upgrade adds a key.
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === "./records.ts" && context.parentURL?.endsWith("?allowlist-only")) {
      const sourceUrl = JSON.stringify(next(specifier, context).url);
      const source = `export * from ${sourceUrl};
        import { recordKeys as original } from ${sourceUrl};
        export const recordKeys = [...original, ${JSON.stringify(unknown)}];`;
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) };
    }
    if (specifier !== "@react-native-async-storage/async-storage") return next(specifier, context);
    const source = `
      const disk = new Map();
      export default {
        getAllKeys: async () => [...disk.keys()],
        multiGet: async keys => keys.map(k => [k, disk.get(k) ?? null]),
        multiSet: async rows => rows.forEach(([k,v]) => disk.set(k,v)),
        multiRemove: async keys => keys.forEach(k => disk.delete(k))
      };
    `;
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) };
  } });
  try {
    const path = new URL("../apps/mobile/src/features/sync/storage.ts", import.meta.url);
    const app: Replica = await import(path.href);
    const owner = crypto.randomUUID(), other = crypto.randomUUID();
    const row = { record_key: unknown, revision: 7, payload: { draft: "example" } };
    const mirror = "account-sync/base/" + owner + "/" + unknown;
    const disk = app.recordStorage;
    await app.bindRecords(owner, owner);
    await app.exchangeRecords(owner, async (known, changes) => {
      assert.equal(known[unknown], undefined);
      assert.deepEqual(changes, []);
      return [row];
    });
    assert.equal(await disk.getItem(unknown), null, "no visible record on the old client");
    assert.deepEqual(JSON.parse((await disk.getItem(mirror))!), row, "the same row is on disk in the base cache");

    const meta = "dayframe-habit-meta-v1";
    const order = "dayframe-habit-order-v1";
    const habit = crypto.randomUUID();
    const edits = { [meta]: { [habit]: { after: "wake", minutes: 7, weekdays: [1, 4], future: "keep" } }, [order]: [habit] };
    for (const [key, value] of Object.entries(edits)) await disk.setItem(key, JSON.stringify(value));

    // Offline on the phone. A remote client saves and archives a completely separate draft.
    const connection = crypto.randomUUID();
    const remote = createDraftSandbox()(() => ({
      owner, client: "claude", connection, epoch: 1, expiresAtMs: Date.now() + 60_000, revoked: false,
      scopes: ["routine_drafts:read", "routine_drafts:save", "routine_drafts:archive"],
    }));
    function save(args: object) {
      const preview = JSON.parse(remote.callTool("preview_routine_draft", args).content[0].text);
      const outcome = remote.callTool(preview.next_tool, { preview_id: preview.preview_id });
      return JSON.parse(outcome.content[0].text);
    }
    const created = save({ action: "create", name: "출근 전", weekdays: [1, 2, 3, 4, 5], steps: [{ title: "스트레칭", minutes: 8 }] });
    assert.equal(save({ action: "archive", draft_id: created.draft_id, expected_revision: 1 }).saved_revision, 2);
    assert.equal(await disk.getItem(unknown), null);
    assert.deepEqual(JSON.parse((await disk.getItem(mirror))!), row);
    await app.detachRecords(owner);
    await app.bindRecords(other, null);
    assert.equal(await disk.getItem(meta), null);
    await app.detachRecords(other);
    await app.bindRecords(owner, null);
    for (const [key, value] of Object.entries(edits)) assert.deepEqual(JSON.parse((await disk.getItem(key))!), value);

    await app.exchangeRecords(owner, async (known, changes) => {
      assert.equal(known[unknown], 7, "an unchanged draft would not be downloaded again, even after a rebind");
      assert.deepEqual(Object.fromEntries(changes.map(c => [c.key, c.value])), edits);
      return changes.map(c => ({ record_key: c.key, revision: 1, payload: c.value }));
    });
    for (const [key, value] of Object.entries(edits)) assert.deepEqual(JSON.parse((await disk.getItem(key))!), value);

    // Simulate only adding the key to recordKeys on upgrade, with no migration. The old base
    // revision plus absent local value would send a deletion. Inspect the request, never apply it.
    const upgrade: Replica = await import(path.href + "?allowlist-only");
    await upgrade.bindRecords(owner, owner);
    await upgrade.exchangeRecords(owner, async (known, changes) => {
      assert.equal(known[unknown], 7);
      assert.deepEqual(changes, [{ key: unknown, revision: 7, value: null }]);
      return [];
    });
  } finally {
    hooks.deregister();
  }
});
