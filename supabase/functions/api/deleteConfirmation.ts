// Server-enforced confirmation for permanent deletes. A connector that sends only an ID gets a preview and nothing is
// deleted. Deletion needs the exact current name, the preview's confirm_token and an explicit confirm_delete. The token
// binds the confirmation to the previewed state (name, last change, subtasks, completion): anything different since the
// preview refuses with a fresh preview. The delete itself is also conditional on the name.

import { RecordError } from "../../../packages/shared/personalRecords.ts";

export const confirmProperties = {
  preview_only: { type: "boolean", description: "true: only describe what would be deleted." },
  expected: { type: "string", description: "Exact current title or name, copied from the preview." },
  confirm_token: { type: "string", description: "confirm_token from the preview the owner confirmed." },
  confirm_delete: { type: "boolean", description: "true only after the owner explicitly confirmed this permanent deletion." },
} as const;

export class ConfirmFailure extends Error {}

type Args = Record<string, unknown>;

/** `preview` unless the call explicitly confirms with a token. Malformed confirmation fields are refused, never guessed. */
export function deleteStep(args: Args): "preview" | "delete" {
  for (const key of ["preview_only", "confirm_delete"] as const) {
    if (key in args && typeof args[key] !== "boolean") throw new ConfirmFailure(key + " must be true or false.");
  }
  for (const key of ["expected", "confirm_token"] as const) {
    if (key in args && typeof args[key] !== "string") throw new ConfirmFailure(key + " must be copied exactly from the preview.");
  }
  return args.preview_only === true || args.confirm_delete !== true || typeof args.confirm_token !== "string" ? "preview" : "delete";
}

/** The confirming name must match the fresh read exactly. */
export function requireExpected(args: Args, current: string) {
  if (args.expected !== current) {
    throw new ConfirmFailure("expected does not match the current name. Nothing was deleted. Preview again and confirm the exact name.");
  }
}

/** A short digest of the previewed state. Not a secret: it only proves the confirmation saw this exact state. */
export async function confirmToken(parts: readonly unknown[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts))));
  return [...bytes.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export const confirmHint = "Nothing was deleted. Show this to the owner. Only after an explicit yes, call again with expected set to the exact name, confirm_token from this preview and confirm_delete true.";
export const changedNote = "Changed since the preview. Nothing was deleted. Show this fresh preview to the owner and confirm again.";

/** The two steps for one record. `state` is everything the token vouches for, `name` what `expected` must repeat. */
export async function confirmDelete(args: Args, target: { area: string; id: string; name: string; item: Args; state: unknown;
  warning: string; remove: () => Promise<unknown> }) {
  const { area, id, name, item, state, warning, remove } = target;
  const step = deleteStep(args);
  const token = await confirmToken([area, id, state]);
  const preview = { preview: true, deleted: false, permanent: true, area, expected: name, item, confirm_token: token, warning, hint: confirmHint };
  if (step === "preview") return preview;
  requireExpected(args, name);
  if (args.confirm_token !== token) return { ...preview, refused: changedNote };
  try { await remove(); }
  catch (error) {
    if (error instanceof ConfirmFailure || error instanceof RecordError) throw error;
    throw new ConfirmFailure("The reply was lost, so it is not certain whether this was deleted. Read it again: if the ID is not found, it is gone.");
  }
  return { deleted: name, area };
}
