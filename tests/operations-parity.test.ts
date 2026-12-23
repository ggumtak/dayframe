import assert from "node:assert/strict";
import { test } from "node:test";
import { type McpTarget, OPERATIONS } from "../packages/shared/operations.ts";
import { tools } from "../supabase/functions/api/mcp.ts";

// The other half, 에일리's own commands and settings, is in apps/mobile/src/features/ai/parity.test.ts.
const byName = new Map(tools.map(tool => [tool.name, tool]));
const props = (tool: string) => (byName.get(tool)!.inputSchema.properties ?? {}) as Record<string, any>;
const strings = (schema: any): string[] => schema?.enum ?? (schema?.const === undefined ? [] : [schema.const]);
// The words a tool uses for "which operation". `program` and `day_kind` stay plain fields.
const actionWords = ["action", "step_action", "mode", "view"];
const actionsOf = (tool: string) => actionWords.flatMap(word => tool === "list_tasks" ? [] : strings(props(tool)[word]));
const targets = OPERATIONS.flatMap(op => "tool" in op.mcp ? [{ op, target: op.mcp as McpTarget }] : []);

test("every operation decides about both sides, and gives a reason for a missing one", () => {
  assert.equal(new Set(OPERATIONS.map(op => op.id)).size, OPERATIONS.length, "duplicate IDs");
  for (const { id, ai, mcp } of OPERATIONS) for (const side of [ai, mcp]) {
    if ("commands" in side || "tool" in side) continue;
    const reason = "none" in side ? side.none : side.todo;
    assert.ok(reason.trim().length >= 10, id + ": " + reason);
  }
});

test("every MCP target exists in the real schemas", () => {
  for (const { op, target } of targets) {
    assert.ok(byName.has(target.tool), op.id + ": " + target.tool);
    const fields = props(target.tool);
    if (target.area) assert.ok(strings(fields.area).includes(target.area), op.id + ": area " + target.area);
    if (target.action) assert.ok(actionsOf(target.tool).includes(target.action), op.id + ": action " + target.action);
    for (const field of target.fields ?? []) assert.ok(field in fields, op.id + ": field " + field);
  }
});

test("every MCP tool, area and action belongs to an operation", () => {
  for (const tool of tools) {
    const claimed = targets.filter(t => t.target.tool === tool.name).map(t => t.target);
    assert.ok(claimed.length, "unclaimed tool " + tool.name);
    for (const area of strings(props(tool.name).area)) assert.ok(claimed.some(t => t.area === area), "unclaimed " + tool.name + " area " + area);
    for (const action of actionsOf(tool.name)) assert.ok(claimed.some(t => t.action === action), "unclaimed " + tool.name + " action " + action);
  }
});

test("a delete is confirmed and sits in a tool marked destructive", () => {
  for (const op of OPERATIONS) {
    assert.equal(op.risk === "delete", op.confirm !== "none", op.id);
    if (op.risk !== "delete" || !("tool" in op.mcp)) continue;
    const { tool, fields = [] } = op.mcp;
    assert.equal((byName.get(tool)!.annotations as { destructiveHint?: boolean }).destructiveHint, true, op.id);
    assert.ok("preview_only" in props(tool), op.id);
    if (op.confirm === "token") assert.ok(fields.includes("confirm_token") && fields.includes("expected"), op.id);
  }
});

test("reads use read-only tools and timers are never offered over MCP", () => {
  for (const { op, target } of targets) {
    assert.equal((byName.get(target.tool)!.annotations as { readOnlyHint?: boolean }).readOnlyHint, op.risk === "read", op.id);
  }
  assert.ok(OPERATIONS.filter(op => op.risk === "device").every(op => "none" in op.mcp));
});

test("nothing names the diary that stays private", () => {
  assert.doesNotMatch(JSON.stringify(OPERATIONS), /rewrite|우정잉/i);
  assert.doesNotMatch(JSON.stringify(tools.map(tool => tool.inputSchema)), /rewrite/i);
});

test("the 23 tools keep their names and order", () => {
  assert.deepEqual(tools.map(tool => tool.name), [
    "get_personal_record", "set_weekly_memo", "list_history", "get_day_types", "merge_day_type", "delete_day_type",
    "get_skincare_routine", "set_skincare_routine", "get_workout_routines", "set_workout_routines", "list_tasks", "add_task",
    "update_task", "complete_task", "reopen_task", "delete_task", "move_overdue_to_today", "list_projects", "list_habits",
    "add_habit", "log_habit", "remove_habit", "edit_item",
  ]);
});
