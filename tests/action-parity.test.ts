import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tools } from "../supabase/functions/api/mcp.ts";

// E1: docs/action-parity.md must name every MCP tool and area, and every row must carry a known status.
const doc = readFileSync(new URL("../docs/action-parity.md", import.meta.url), "utf8");
const named = (name: string) => doc.includes("`" + name + "`");

test("action parity lists every MCP tool and every area", () => {
  assert.equal(tools.length, 23);
  for (const tool of tools) assert.ok(named(tool.name), "missing tool " + tool.name);
  const areas = new Set<string>();
  for (const tool of tools) {
    const area = (tool.inputSchema as { properties?: { area?: { enum?: string[] } } }).properties?.area?.enum;
    area?.forEach(value => areas.add(value));
  }
  assert.ok(areas.size > 20);
  for (const area of areas) assert.ok(named(area), "missing area " + area);
});

test("every matrix row has a status, and every exclusion gives its reason", () => {
  const rows = doc.split("## Matrix")[1].split("\n## ")[0].split("\n").filter(line => /^\|[A-Z]\d+ /.test(line));
  assert.ok(rows.length >= 60);
  const ids = rows.map(row => row.slice(1).split(" ")[0]);
  assert.equal(new Set(ids).size, ids.length, "duplicate action IDs");
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const cells = row.split("|").slice(1, -1);
    assert.equal(cells.length, 12, row);
    const status = cells[11].trim();
    const kind = status.split(":")[0];
    assert.ok(["implemented", "next", "phone-only", "excluded"].includes(kind), row);
    if (kind === "excluded") assert.ok(status.length > "excluded: ".length + 10, "exclusion without a reason: " + row);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  // Every row marked next is in the next-batch list.
  const next = doc.split("## Next batch")[1];
  for (const row of rows.filter(r => r.split("|").slice(1, -1)[11].trim() === "next")) {
    const id = row.slice(1).split(" ")[0];
    const range = [...next.matchAll(/\(([^)]*)\)/g)].map(m => m[1]).join(",");
    const covered = range.split(/,\s*/).some(part => {
      const [from, to] = part.split("–");
      if (!to) return from.trim() === id;
      const [letter, a] = [from.trim()[0], Number(from.trim().slice(1))];
      return id[0] === letter && Number(id.slice(1)) >= a && Number(id.slice(1)) <= Number(to.trim().slice(1));
    });
    assert.ok(covered, "next row not listed in the next batch: " + id);
  }
  assert.ok(counts.implemented > 0 && counts.next > 0 && counts["phone-only"] > 0 && counts.excluded > 0);
});
