/**
 * What a failed journal callable means for the screen (API contract in tasks/todo.md). Callable errors carry codes
 * such as "functions/permission-denied" and a message with the server's reason ("NOTE_CHANGED", ...).
 */
export type JournalErrorKind =
  | "denied"
  | "signed_out"
  | "note_changed"
  | "provider_changed"
  | "confirmation_required"
  | "unavailable"
  | "full"
  | "not_found"
  | "failed";

export function journalErrorOf(error: unknown): JournalErrorKind {
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code.replace(/^functions\//, "") : "";
  const message = typeof e.message === "string" ? e.message : "";
  switch (code) {
    case "permission-denied":
      return "denied";
    case "unauthenticated":
      return "signed_out";
    case "failed-precondition":
      if (message.includes("NOTE_CHANGED")) return "note_changed";
      if (message.includes("PROVIDER_CHANGED")) return "provider_changed";
      if (message.includes("CONFIRMATION_REQUIRED")) return "confirmation_required";
      return "failed";
    case "unavailable":
      return "unavailable";
    case "resource-exhausted":
      return message.includes("JOURNAL_FULL") ? "full" : "failed";
    case "not-found":
      return "not_found";
    default:
      return "failed";
  }
}
