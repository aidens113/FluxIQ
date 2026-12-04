import type { DeepFoldStep } from "@fluxiq/contracts/core";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentModelLens } from "./lens.ts";

/**
 * What a model reads of an object that is one of Core's own node records, each
 * recognised by its closed shape and nothing else:
 *
 * - an identity record (`environmentSavedNode`: its one key is `attributes`)
 *   keeps the attributes the environment shows, in declared order;
 * - the value a kept row holds its unshown columns under (its two keys are
 *   `attributes` and `capturedOnly`) keeps only that it is there;
 * - a cell holding a row's node (it has a `rowNode`) has the attribute values
 *   kept beside the record cut to the ones the environment shows. Its record is
 *   an identity record, so it and whatever else the cell holds (an item's whole
 *   hierarchy) are read on: the step of a fold over the whole value.
 *
 * Undefined for every other value, which is nobody's record and is never judged
 * here: an object with other keys beside `attributes` is data or a schema of
 * its own. An attribute's value is read by its name alone and passes as it is,
 * so a record one of Core's own screens has already been through (a withheld
 * value is null, a list its count) is cut like any other.
 *
 * A record names no id: an id holds for one run's views, and the request a
 * record reaches (a saved Flow read back into a draft, a judge's trail) is not
 * one.
 */
export function environmentRecordForModel(lens: EnvironmentModelLens, value: JsonObject): DeepFoldStep<JsonValue, JsonValue> | undefined {
  const attributes = own(value, "attributes");
  if (!isMap(attributes)) return undefined;
  const keys = Object.keys(value).length;
  if (keys === 1) return { result: { attributes: shownOf(lens, attributes) } };
  if (keys === 2 && own(value, "capturedOnly") === true) return { result: { capturedOnly: true } };
  if (!isMap(own(value, "rowNode"))) return undefined;
  const keyed = Object.keys(value);
  return { inner: Object.values(value), close: (read) => Object.fromEntries(keyed.map((key, at): [string, JsonValue] => [key, key === "attributes" ? shownOf(lens, attributes) : read[at]!])) };
}

function shownOf(lens: EnvironmentModelLens, attributes: JsonObject): JsonObject {
  return Object.fromEntries(lens.shown.flatMap((name): [string, JsonValue][] => (Object.hasOwn(attributes, name) ? [[name, attributes[name]!]] : [])));
}

function own(value: JsonObject, key: string): JsonValue | undefined {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

function isMap(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
