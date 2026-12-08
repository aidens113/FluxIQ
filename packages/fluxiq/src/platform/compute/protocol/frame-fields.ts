import { ENVIRONMENT_ID_PATTERN } from "../../environments/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import type { ComputeHostFacts, ComputeResources } from "../model/index.ts";

type Bag = Record<string, unknown>;

/** Ids, nonces, signatures and stream ids: base64url or plain id characters, never spaces or separators. */
const TOKEN_TEXT = /^[A-Za-z0-9_-]{1,512}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;

function refuse(where: string, why: string): ComputeRefusal {
  return new ComputeRefusal("invalid-request", `${where}: ${why}`);
}

function record(value: unknown, keys: readonly string[], where: string): Bag {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw refuse(where, "expected an object");
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw refuse(where, "expected a plain object");
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw refuse(where, `unknown field "${key}"`);
  }
  return value as Bag;
}

function present(bag: Bag, key: string, where: string): unknown {
  if (!Object.hasOwn(bag, key)) throw refuse(where, `missing "${key}"`);
  return bag[key];
}

function text(bag: Bag, key: string, where: string): string {
  const value = present(bag, key, where);
  if (typeof value !== "string" || value === "") throw refuse(where, `"${key}" must be non-empty text`);
  return value;
}

function nullableText(bag: Bag, key: string, where: string): string | null {
  return present(bag, key, where) === null ? null : text(bag, key, where);
}

function token(bag: Bag, key: string, where: string): string {
  const value = text(bag, key, where);
  if (!TOKEN_TEXT.test(value)) throw refuse(where, `"${key}" is not an id`);
  return value;
}

function sha256(bag: Bag, key: string, where: string): string {
  const value = text(bag, key, where);
  if (!SHA256_HEX.test(value)) throw refuse(where, `"${key}" is not a SHA-256 digest`);
  return value;
}

function environmentId(bag: Bag, key: string, where: string): string {
  const value = text(bag, key, where);
  if (!ENVIRONMENT_ID_PATTERN.test(value)) throw refuse(where, `"${key}" is not an environment id`);
  return value;
}

function count(bag: Bag, key: string, where: string): number {
  const value = present(bag, key, where);
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw refuse(where, `"${key}" must be a whole number`);
  return value;
}

function nullableCount(bag: Bag, key: string, where: string): number | null {
  return present(bag, key, where) === null ? null : count(bag, key, where);
}

function amount(bag: Bag, key: string, where: string): number {
  const value = present(bag, key, where);
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw refuse(where, `"${key}" must be a number`);
  return value;
}

function flag(bag: Bag, key: string, where: string): boolean {
  const value = present(bag, key, where);
  if (typeof value !== "boolean") throw refuse(where, `"${key}" must be true or false`);
  return value;
}

function exactly<T>(bag: Bag, key: string, where: string, expected: T): T {
  if (present(bag, key, where) !== expected) throw refuse(where, `"${key}" must be ${String(expected)}`);
  return expected;
}

function oneOf<T extends string>(bag: Bag, key: string, where: string, values: readonly T[]): T {
  const value = present(bag, key, where);
  if (typeof value !== "string" || !(values as readonly string[]).includes(value)) throw refuse(where, `"${key}" is not one of ${values.join(", ")}`);
  return value as T;
}

function list(bag: Bag, key: string, where: string): unknown[] {
  const value = present(bag, key, where);
  if (!Array.isArray(value)) throw refuse(where, `"${key}" must be a list`);
  return value;
}

function resources(value: unknown, where: string): ComputeResources {
  const bag = record(value, ["memoryBytes", "cpus", "diskBytes"], where);
  return { memoryBytes: count(bag, "memoryBytes", where), cpus: amount(bag, "cpus", where), diskBytes: count(bag, "diskBytes", where) };
}

function facts(value: unknown, where: string): ComputeHostFacts {
  const bag = record(value, ["name", "os", "arch", "dockerVersion", "agentVersion", "reported"], where);
  return {
    name: text(bag, "name", where),
    os: text(bag, "os", where),
    arch: text(bag, "arch", where),
    dockerVersion: text(bag, "dockerVersion", where),
    agentVersion: text(bag, "agentVersion", where),
    reported: resources(bag["reported"], `${where}.reported`)
  };
}

/**
 * Strict readers for decoded wire values: an unknown field, a missing one, a wrong type or an
 * out-of-range number refuses the whole value with `invalid-request`. Nothing is coerced.
 */
export const computeFrameFields = Object.freeze({
  record,
  present,
  text,
  nullableText,
  token,
  sha256,
  environmentId,
  count,
  nullableCount,
  amount,
  flag,
  exactly,
  oneOf,
  list,
  resources,
  facts,
  refuse
});
