// Canonical JSON text: the same value always gives the same text, whatever order its
// object keys were written in. Spec hashes and other identities are computed over it.

import type { JsonValue } from "../../core.ts";
import { serializeJson } from "./serialize.ts";

/**
 * Serialises a JSON value with object keys sorted by UTF-16 code unit order and no
 * whitespace. Arrays keep their order; numbers and strings are written as
 * `JSON.stringify` writes them, so `-0` is `0`.
 */
export function canonicalJson(value: JsonValue): string {
  return serializeJson(value, { sortKeys: true });
}
