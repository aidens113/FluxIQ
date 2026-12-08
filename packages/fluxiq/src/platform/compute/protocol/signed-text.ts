import type { ComputeSignaturePurpose } from "./types.ts";

/**
 * The exact bytes a compute signature covers: the UTF-8 of the JSON array `[purpose, ...fields]`.
 * JSON of strings and integers has one spelling, so both sides build the same bytes, and the
 * purpose keeps a signature made for one use from being accepted for another.
 */
export function computeSignedText(purpose: ComputeSignaturePurpose, fields: readonly (string | number)[]): Buffer {
  for (const field of fields) {
    if (typeof field === "number" && !Number.isSafeInteger(field)) throw new TypeError("A signed number must be a whole number");
  }
  return Buffer.from(JSON.stringify([purpose, ...fields]), "utf8");
}
