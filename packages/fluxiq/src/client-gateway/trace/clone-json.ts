// A deep-frozen JSON copy of a structured value (source test T04): once taken,
// later mutation of the live object cannot reach it. It keeps exactly what the
// wire would carry -- key order, explicit null, empty collections, unknown
// fields -- and leaves out a property whose value is `undefined`, which the
// wire also omits. Anything the wire would silently change (a function, a
// non-finite number, a Date or Map, a cycle, an array hole) is refused with
// the path that held it, never quietly converted.

import { deepFold } from "@fluxiq/contracts/core";
import type { ClientGatewayTraceJsonValue } from "./types.ts";

/** Throws, naming the path, when `value` is not plain JSON data. */
export function cloneClientGatewayTraceJson(value: unknown): ClientGatewayTraceJsonValue {
  const ancestors = new Set<object>();
  return deepFold<At, ClientGatewayTraceJsonValue>({ value, path: "" }, ({ value: at, path }) => {
    if (at === null || typeof at === "string" || typeof at === "boolean") return { result: at };
    if (typeof at === "number") {
      if (!Number.isFinite(at)) throw new Error(`trace payload at "${path}" is a non-finite number`);
      return { result: at };
    }
    if (at === HOLE) throw new Error(`trace payload at "${path}" is a hole or undefined`);
    if (typeof at !== "object") throw new Error(`trace payload at "${path}" is a ${typeof at}, not JSON data`);
    if (ancestors.has(at)) throw new Error(`trace payload at "${path}" is a cycle`);
    ancestors.add(at);
    const frozen = (copy: ClientGatewayTraceJsonValue): ClientGatewayTraceJsonValue => {
      ancestors.delete(at);
      return Object.freeze(copy);
    };
    if (Array.isArray(at)) return { inner: itemsOf(at, path), close: frozen };
    const prototype: unknown = Object.getPrototypeOf(at);
    if (prototype !== Object.prototype && prototype !== null) throw new Error(`trace payload at "${path}" is not a plain object`);
    const fields = Object.entries(at).filter(([, field]) => field !== undefined);
    // fromEntries defines own data properties, so a "__proto__" key stays a key.
    return { inner: fields.map(([key, field]) => ({ value: field as unknown, path: `${path}/${key}` })), close: (copies) => frozen(Object.fromEntries(fields.map(([key], place) => [key, copies[place]!]))) };
  });
}

/** A value being copied, and where it is. */
type At = { value: unknown; path: string };

/** What stands for an array's hole, or an undefined item of it, until its turn: refused then, so the path named is the first that cannot be kept. */
const HOLE = Symbol("hole");

function itemsOf(value: readonly unknown[], path: string): At[] {
  return Array.from(value, (item, index) => ({ value: item === undefined ? HOLE : item, path: `${path}/${index}` }));
}
