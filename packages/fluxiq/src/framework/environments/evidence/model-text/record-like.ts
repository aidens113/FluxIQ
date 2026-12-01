import { environmentKeyName } from "./key-name.ts";
import type { EnvironmentModelLens } from "./lens.ts";

/**
 * True when an object is shaped like an identity record or an attribute map:
 * it has an `attributes` key in any spelling (`Attributes`, `attrs`), or it
 * names at least two declared attributes by key, one of them an attribute the
 * model is not shown. The caller asks only of an object that is not a record
 * exactly as Core writes it, and withholds it whole.
 */
export function environmentRecordLike(lens: EnvironmentModelLens, value: object): boolean {
  let declared = 0;
  let hidden = false;
  for (const key of Object.keys(value)) {
    const name = environmentKeyName(key);
    if (name === "attributes" || name === "attrs") return true;
    if (!lens.declaredKeys.has(name)) continue;
    declared += 1;
    hidden ||= lens.hiddenKeys.has(name);
  }
  return declared >= 2 && hidden;
}
