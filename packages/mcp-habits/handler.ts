import { z } from "zod";
import { ApiProblem, readJson } from "../../supabase/functions/api/http.ts";
import { hashToken } from "../../supabase/functions/api/mcp.ts";
import { HabitInputError, openHabitService, type OwnerTransaction } from "./habits.ts";

/**
 * Deliberately no production implementation or registration. A trusted adapter must resolve a
 * dedicated grant by hash, lock it against revocation, and run the callback in one READ COMMITTED
 * transaction under the verified owner's authenticated role. Never use mcp_connections as grants.
 * Return null for an unknown credential, commit on success and roll back exceptions.
 */
export type WithGrant = (hash: string, run: (tx: OwnerTransaction, grant: unknown) => Promise<Response>) => Promise<Response | null>;

const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const message = z.strictObject({
  jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.int()]).optional(),
  method: z.string(), params: z.record(z.string(), z.unknown()).optional(),
});
const call = z.strictObject({
  name: z.string(), arguments: z.record(z.string(), z.unknown()).optional(), _meta: z.unknown().optional(),
});
const headers = { "Cache-Control": "no-store" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
const denied = () => new Response(null, { status: 401, headers: { ...headers, "WWW-Authenticate": "Bearer" } });

/** A separate stateless MCP candidate, never mounted on the existing token URL. */
export function createScopedHabitMcp(resource: string, withGrant: WithGrant) {
  const url = new URL(resource);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !/^(?:\/functions\/v1)?\/api\/mcp$/.test(url.pathname)) throw new Error("Invalid scoped MCP resource");
  return async (request: Request): Promise<Response> => {
    if (request.url !== url.href) return new Response(null, { status: 404, headers });
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== url.origin) return new Response(null, { status: 403, headers });
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
    const version = request.headers.get("mcp-protocol-version");
    if (version !== null && !versions.includes(version)) return new Response(null, { status: 400, headers });
    const token = /^Bearer ([A-Za-z0-9._~-]{32,2048})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token) return denied();

    // Read and bound the body before acquiring a transaction. Never execute a batch or a notification.
    let body: z.infer<typeof message>;
    try {
      body = await readJson(request, message);
    } catch (error) {
      const parse = error instanceof ApiProblem && error.code === "INVALID_JSON";
      return json({ jsonrpc: "2.0", id: null, error: parse ? { code: -32700, message: "Parse error" }
        : { code: -32600, message: "Invalid request" } }, error instanceof ApiProblem ? error.status : 400);
    }
    const { id, method, params } = body;
    const ok = (result: unknown) => json({ jsonrpc: "2.0", id, result });
    const fail = (code: number, message: string) => json({ jsonrpc: "2.0", id, error: { code, message } });
    const hash = await hashToken(token);
    try {
      return await withGrant(hash, async (tx, raw) => {
        const service = await openHabitService(tx, raw, url.href, hash);
        if (!service) return denied();
        if (id === undefined) return new Response(null, { status: 202, headers });
        switch (method) {
          case "initialize": {
            const v = params?.protocolVersion;
            return ok({
              protocolVersion: typeof v === "string" && versions.includes(v) ? v : versions[0],
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: "dayframe", title: "Dayframe", version: "1.0.0" },
              instructions: "Use list_habit_targets first. Ask the user to disambiguate similar names and confirm changes. Never guess an ID or retry a conflict automatically.",
            });
          }
          case "ping": return ok({});
          case "tools/list": return ok({ tools: service.definitions });
          case "tools/call": {
            const input = call.safeParse(params);
            if (!input.success) return fail(-32602, "Invalid parameters");
            const result = service.call(input.data.name, input.data.arguments ?? {});
            if (!result) return fail(-32602, "Unknown tool");
            return ok({ content: [{ type: "text", text: JSON.stringify(await result) }] });
          }
          default: return fail(-32601, "Method not found");
        }
      }) ?? denied();
    } catch (error) {
      // Let the adapter roll back before sending a tool error. Never copy driver details to an assistant.
      if (error instanceof HabitInputError) return ok({ isError: true, content: [{ type: "text", text: error.message }] });
      return json({ error: "Service unavailable" }, 503);
    }
  };
}
