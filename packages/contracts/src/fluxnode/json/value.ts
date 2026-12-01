// Whether an untrusted value is JSON, and zod schemas that accept only JSON. A value
// is JSON when it is null, a boolean, a finite number, a string, a dense array of JSON
// or a plain object of JSON: no undefined, NaN, Infinity, function, class instance,
// symbol, bigint or cycle.

import { z } from "zod";
import { findNonJsonPart, isPlainObject } from "../json-portable/index.ts";
import type { JsonObject, JsonValue } from "../../core.ts";

/** @deprecated JSON validation is iterative and no longer refuses source data by depth. */
export const JSON_VALUE_MAX_DEPTH = 256;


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
