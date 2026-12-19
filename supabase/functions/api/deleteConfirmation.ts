// Server-enforced confirmation for permanent deletes. A connector that sends only an ID gets a preview and nothing is
// deleted; deletion needs a fresh exact name and an explicit confirm_delete, and the delete itself is conditional on
// that name so a rename in between refuses instead of deleting something else. Archive stays a separate, recoverable path.

export const confirmProperties = {
  preview_only: { type: "boolean", description: "true: only describe what would be deleted." },
  expected: { type: "string", description: "Exact current title or name, copied from the preview." },
  confirm_delete: { type: "boolean", description: "true only after the owner explicitly confirmed this permanent deletion." },
} as const;

export class ConfirmFailure extends Error {}

type Args = Record<string, unknown>;

/** `preview` unless the call explicitly confirms. Malformed confirmation fields are refused, never guessed. */
export function deleteStep(args: Args): "preview" | "delete" {
  for (const key of ["preview_only", "confirm_delete"] as const) {
    if (key in args && typeof args[key] !== "boolean") throw new ConfirmFailure(key + " must be true or false.");
  }
  if ("expected" in args && typeof args.expected !== "string") throw new ConfirmFailure("expected must be the exact current name.");
  return args.preview_only === true || args.confirm_delete !== true ? "preview" : "delete";
}

/** The confirming name must match the fresh read exactly. */
export function requireExpected(args: Args, current: string) {
  if (args.expected !== current) {
    throw new ConfirmFailure("expected does not match the current name. Nothing was deleted. Preview again and confirm the exact name.");
  }
}

export const confirmHint = "Nothing was deleted. Show this to the owner. Only after an explicit yes, call again with expected set to the exact name and confirm_delete true.";
