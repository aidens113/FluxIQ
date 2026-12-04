import type { Environment, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { environmentDataAttributeShown } from "./attribute-shown.ts";
import { environmentFoldedKey } from "./folded-key.ts";

/** The folded names of an environment's unshown attributes, by those attributes, read once: rows are many. */
const unshown = new WeakMap<EnvironmentNodeAttributes, ReadonlySet<string>>();

/** Whether a key a client wrote names, in any spelling, an attribute the environment declares and does not show. */
export function environmentUnshownKey(environment: Environment, key: string): boolean {
  let names = unshown.get(environment.attributes);
  if (names === undefined) {
    names = new Set(Object.keys(environment.attributes).filter((name) => !environmentDataAttributeShown(environment, name)).map(environmentFoldedKey));
    unshown.set(environment.attributes, names);
  }
  return names.has(environmentFoldedKey(key));
}
