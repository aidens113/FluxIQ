import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentSavedNode } from "../../targets/index.ts";
import type { EnvironmentModelLens } from "./lens.ts";

/**
 * What a model reads of an identity record, and the one way model text is made
 * from one: the record must be exactly as Core writes it (`environmentSavedNode`
 * recognises it), and what is read is its attributes the environment shows, in
 * declared order, and nothing else. Undefined for any other value; the caller
 * withholds such a value whole when it is shaped like a record.
 *
 * A record names no id: an id holds for one run's views, and the text a record
 * reaches (a saved Flow read back into a draft, a judge's trail) is not one.
 */
export function environmentRecordForModel(lens: EnvironmentModelLens, value: unknown): JsonObject | undefined {
  const record = environmentSavedNode(value);
  if (!record) return undefined;
  const attributes: JsonObject = {};
  for (const name of lens.shown) {
    if (Object.hasOwn(record.attributes, name)) attributes[name] = record.attributes[name] as JsonValue;
  }
  return { attributes };
}
