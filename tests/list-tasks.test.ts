import assert from "node:assert/strict";
import { test } from "node:test";
import { parityBackend } from "./parityBackend.ts";

test("a list name that does not exist is an error, not an empty list", async () => {
  const b = await parityBackend({ tables: { projects: [{ id: "00000000-0000-4000-8000-000000000001", name: "업무", position: 1 }] } });
  assert.equal((await b.ok("list_tasks", { view: "all", project: " 업무 " })).total, 0);
  assert.match(await b.refused("list_tasks", { view: "all", project: "업뮤" }), /list_projects/);
});
