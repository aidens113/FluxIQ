import { createHash } from "node:crypto";
import type { JsonValue } from "../../../core/index.ts";

/** Characters kept of a digest: 132 bits, so two values never share one, and a run that keeps many keeps little. */
const DIGEST_CHARACTERS = 22;
/** Characters gathered before they are hashed. */
const HASHED_AT_ONCE = 65_536;

/**
 * One JSON value as a short digest, the same for equal values whatever order
 * their fields are in. What progress keeps is these, never a row or a state.
 * `leaves` names the fields left out. It walks with no recursion, so a value of
 * any depth is digested.
 */
export function automationStudioProgressDigest(value: JsonValue | undefined, leaves?: (field: string) => boolean): string {
  const hash = createHash("sha256");
  let text = "";
  // Last in, first written: each entry is a value still to write, or the text between two.
  const pending: Array<{ value: JsonValue | undefined } | string> = [{ value }];
  while (pending.length) {
    const next = pending.pop()!;
    if (typeof next === "string") text += next;
    else if (Array.isArray(next.value)) {
      pending.push("]");
      for (let index = next.value.length - 1; index >= 0; index -= 1) pending.push(",", { value: next.value[index] });
      pending.push("[");
    } else if (next.value && typeof next.value === "object") {
      const fields = Object.keys(next.value).filter((field) => !leaves?.(field)).sort();
      pending.push("}");
      for (let index = fields.length - 1; index >= 0; index -= 1) {
        const field = next.value[fields[index]!];
        if (field !== undefined) pending.push(",", { value: field }, `${JSON.stringify(fields[index])}:`);
      }
      pending.push("{");
    } else text += JSON.stringify(next.value) ?? "null";
    if (text.length < HASHED_AT_ONCE) continue;
    hash.update(text);
    text = "";
  }
  return hash.update(text).digest("base64url").slice(0, DIGEST_CHARACTERS);
}
