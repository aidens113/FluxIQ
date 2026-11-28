// Whether an untrusted value is JSON, and zod schemas that accept only JSON. A value
// is JSON when it is null, a boolean, a finite number, a string, a dense array of JSON
// or a plain object of JSON: no undefined, NaN, Infinity, function, class instance,
// symbol, bigint or cycle.

import { z } from "zod";
import type { JsonObject, JsonValue } from "../../core.ts";

/** @deprecated JSON validation is iterative and no longer refuses source data by depth. */
export const JSON_VALUE_MAX_DEPTH = 256;

/**
 * The JSON Pointer steps to the first part of `value` that is not JSON, or null when
 * all of it is. Traversal is iterative; valid source depth is not limited.
 */
export function findNonJsonPart(value: unknown): Array<string | number> | null {
  type Path = { key: string | number; parent: Path | undefined };
  type Visit = { value: unknown; path: Path | undefined } | { exit: object };
  const pathOf = (path: Path | undefined): Array<string | number> => {
    const keys: Array<string | number> = [];
    for (let at = path; at; at = at.parent) keys.push(at.key);
    return keys.reverse();
  };
  const ancestors = new Set<object>();
  const pending: Visit[] = [{ value, path: undefined }];
  while (pending.length) {
    const item = pending.pop()!;
    if ("exit" in item) {
      ancestors.delete(item.exit);
      continue;
    }
    const current = item.value;
    if (current === null || typeof current === "string" || typeof current === "boolean") continue;
    if (typeof current === "number" && Number.isFinite(current)) continue;
    if (typeof current !== "object" || ancestors.has(current) || (!Array.isArray(current) && !isPlainObject(current))) return pathOf(item.path);
    ancestors.add(current);
    pending.push({ exit: current });
    const keys: Array<string | number> = Array.isArray(current) ? Array.from({ length: current.length }, (_, index) => index) : Object.keys(current);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index]!;
      const path = { key, parent: item.path };
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !("value" in descriptor)) pending.push({ value: undefined, path });
      else pending.push({ value: descriptor.value, path });
    }
  }
  return null;
}

/** True when `value` is JSON throughout (see the file header). */
export function isJsonValue(value: unknown): value is JsonValue {
  return findNonJsonPart(value) === null;
}

/** True when `value` is a plain JSON object (not an array, not null). */
export function isJsonObject(value: unknown): value is JsonObject {
  return isPlainObject(value) && isJsonValue(value);
}

/** Accepts any JSON value and refuses the rest, at the step that is not JSON. */
export const jsonValueSchema: z.ZodType<JsonValue, z.ZodTypeDef, unknown> = z.unknown().transform((value, context): JsonValue => {
  const at = findNonJsonPart(value);
  if (at === null) return value as JsonValue;
  context.addIssue({ code: z.ZodIssueCode.custom, path: at, message: "Not a JSON value: use null, a boolean, a finite number, a string, an array or a plain object.", params: { code: "json.not_json" } });
  return z.NEVER;
});

/** Accepts a plain JSON object and refuses the rest. */
export const jsonObjectSchema: z.ZodType<JsonObject, z.ZodTypeDef, unknown> = z.unknown().transform((value, context): JsonObject => {
  if (!isPlainObject(value)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Expected a plain JSON object.", params: { code: "json.not_object" } });
    return z.NEVER;
  }
  const at = findNonJsonPart(value);
  if (at === null) return value as JsonObject;
  context.addIssue({ code: z.ZodIssueCode.custom, path: at, message: "Not a JSON value: use null, a boolean, a finite number, a string, an array or a plain object.", params: { code: "json.not_json" } });
  return z.NEVER;
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
