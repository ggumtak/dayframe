import { equalData } from "../../../packages/shared/dayChanges.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import type { Supabase } from "./http.ts";

// Account records that need no revision from the assistant: each edit names what it changes and lands on the newest one.
export type Row = { revision: number; payload: unknown };
export type Read = (db: Supabase, key: string) => Promise<Row | undefined>;
export const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** One change to a record on its newest revision. `change` returns its input when there is nothing to do. */
export async function editRecord(db: Supabase, read: Read, key: string, change: (payload: unknown) => unknown): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await read(db, key);
    const before = row?.payload ?? null;
    const value = change(before);
    if (value === before || equalData(value, before)) return;
    const revision = row?.revision ?? 0;
    const landed = (row?: Row) => row?.revision === revision + 1 && equalData(row.payload, value);
    let rows: Row[];
    try {
      rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
        { known: {}, changes: [{ key, revision, value }] });
    } catch (error) {
      // The reply may be lost after the change was saved.
      if (landed(await read(db, key).catch(() => undefined))) return;
      throw error;
    }
    if (landed(rows[0] ?? await read(db, key))) return;
  }
  throw new RecordError("This kept changing on another device. Read again before retrying.");
}

/** A record kept as a map by ID. One this server cannot read is never written over. */
export function asMap(payload: unknown): Record<string, unknown> {
  if (payload === null) return {};
  if (!isObject(payload)) throw new RecordError("Unreadable record. Do not overwrite.");
  return payload;
}
