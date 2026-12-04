import type { FluxNodeSecretInputNeeded } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import { fluxNodeInputsWithheld } from "./inputs-withheld.ts";

/**
 * What a person is asked for, to carry on a run whose record kept `inputs` with its secrets withheld: exactly the inputs
 * its resume must give (`./resume-inputs.ts`), each written as `text` where the record kept text, else as `json`.
 * Undefined where nothing was withheld.
 */
export function fluxNodeSecretInputsNeeded(inputs: JsonObject): FluxNodeSecretInputNeeded[] | undefined {
  const needed = fluxNodeInputsWithheld(inputs).map((name): FluxNodeSecretInputNeeded => ({ name, takes: typeof inputs[name] === "string" ? "text" : "json" }));
  return needed.length ? needed : undefined;
}
