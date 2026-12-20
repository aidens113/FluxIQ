import type { NextActionPredictionStore, NextActionPredictionStoreOptions } from "./contracts.ts";
import { createNextActionPredictionStore } from "./store.ts";

const STORES = new WeakMap<object, NextActionPredictionStore>();

/** Returns the shared persistent prediction store for `owner`, creating it on first use. */
export function nextActionPredictionStoreOf(
  owner: object,
  options: NextActionPredictionStoreOptions = {}
): NextActionPredictionStore {
  const known = STORES.get(owner);
  if (known) return known;
  const created = createNextActionPredictionStore(options);
  STORES.set(owner, created);
  return created;
}
