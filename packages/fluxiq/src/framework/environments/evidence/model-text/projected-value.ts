import { deepFold } from "@fluxiq/contracts/core";
import type { JsonValue } from "../../../../core/index.ts";
import type { EnvironmentModelLens } from "./lens.ts";
import { environmentRecordForModel } from "./record-for-model.ts";

/**
 * A value with every node record Core wrote in it, at any depth, as the model
 * may read it (`environmentRecordForModel`), and everything else exactly as it
 * was: text, keys and numbers are never read. One walk over the value, so its
 * cost grows with the value's size and with nothing else.
 */
export function environmentProjectedValue(lens: EnvironmentModelLens, value: JsonValue): JsonValue {
  return deepFold<JsonValue, JsonValue>(value, (at) => {
    if (Array.isArray(at)) return { inner: at, close: (items) => items };
    if (at === null || typeof at !== "object") return { result: at };
    // A value that writes itself as JSON (a date) is projected as it would be sent.
    const toJSON = (at as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return { inner: [toJSON.call(at) as JsonValue], close: ([written]) => written! };
    const record = environmentRecordForModel(lens, at);
    if (record !== undefined) return record;
    const entries = Object.entries(at).filter(([, inner]) => inner !== undefined);
    // Made from entries, so a key such as `__proto__` stays a key.
    return { inner: entries.map(([, inner]) => inner), close: (items) => Object.fromEntries(entries.map(([key], place): [string, JsonValue] => [key, items[place]!])) };
  });
}
