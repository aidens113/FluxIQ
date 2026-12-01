import type { EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeIdentityRecord } from "../../../runtime/environment-nodes/index.ts";

/**
 * A node parameter as a saved step holds it: the target's identity record,
 * exactly as Core writes one (`environmentNodeIdentityRecord`), never its id
 * and never a secret. The record is a closed shape: a plain object whose one
 * key is `attributes`, holding a plain map whose every value is an attribute
 * value (text, a number, a flag, a list of texts, a map of texts, or a box of
 * numbers). Nothing else is a saved target: not an id, not a record with any
 * other key or a key spelled another way, and not a map holding a value of
 * another kind.
 *
 * This is the one place a record is recognised: replay finds its target by it,
 * a planned step keeps it by it, and what a model reads of a record is built
 * only from what it answers (`../evidence/model-text/`). A Flow saved before
 * this check holds the same shape, so it reads as it did.
 */
export function environmentSavedNode(value: unknown): EnvironmentNodeIdentityRecord | undefined {
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "attributes") return undefined;
  const attributes = value.attributes;
  if (!isPlainObject(attributes) || !Object.values(attributes).every(isAttributeValue)) return undefined;
  return { attributes: attributes as EnvironmentNodeAttributeMap };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isAttributeValue(value: unknown): boolean {
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => typeof item === "string");
  if (!isPlainObject(value)) return false;
  const inner = Object.values(value);
  return inner.every((item) => typeof item === "string") || inner.every((item) => typeof item === "number" && Number.isFinite(item));
}
