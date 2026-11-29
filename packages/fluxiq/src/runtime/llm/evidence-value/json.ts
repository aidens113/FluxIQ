import type { JsonValue } from "../../../core/index.ts";

/** How deep a JSON value may nest before it is refused: a recursion guard, not a size limit. */
const AUTOMATION_STUDIO_LLM_JSON_MAX_DEPTH = 64;

/**
 * Whether a value is JSON. No count or length limit: a whole page arrives as
 * one tool result with thousands of elements, and every one of them is shown
 * to the model (`./context-window.ts`). What stays is what makes it JSON at
 * all -- no cycle, finite numbers -- and a recursion guard.
 */
export function isJsonValue(value: unknown, seen = new Set<object>(), depth = 0): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (!value || typeof value !== "object" || depth > AUTOMATION_STUDIO_LLM_JSON_MAX_DEPTH || seen.has(value)) return false;
  // `seen` holds this value's ancestors only: an object reached twice by two
  // paths (a read's first rows are the same objects as its records) is not a
  // cycle. Until 2026-10-02 every object stayed in `seen`, so every list read
  // that returned rows was refused as not JSON (live run `run-muqilf9s-c3211328`).
  seen.add(value);
  const valid = Array.isArray(value)
    ? value.every((item) => isJsonValue(item, seen, depth + 1))
    : Object.values(value as Record<string, unknown>).every((item) => isJsonValue(item, seen, depth + 1));
  seen.delete(value);
  return valid;
}
