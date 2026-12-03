import type { JsonObject } from "../../../../../core/index.ts";
import type { FluxNodeRunCarried } from "../fluxnode-run.ts";
import { fluxNodeWithheldRecords } from "./withheld-records.ts";

/**
 * What a run carries as its record keeps it (`../run-store/`): every occurrence of a secret's text withheld from what
 * the caller wrote, its inputs, options, overrides and data-processing description.
 *
 * What names the run's own execution is kept as it is, whatever the secret is spelled like: the act scope and task a
 * resume must find again, the admitted targets, the correlation id, the rest of its context (Core's ids and settings),
 * and the names of the inputs in `inputNames`, which the FluxNode or pipeline declares and its registration holds
 * already. Any other input's name is withheld with its value.
 */
export function fluxNodeWithheldCarried(carried: FluxNodeRunCarried, texts: readonly string[], inputNames: readonly string[]): FluxNodeRunCarried {
  if (!texts.some((text) => text !== "")) return carried;
  const inputs: JsonObject = {};
  for (const [name, value] of Object.entries(carried.inputs)) {
    inputs[inputNames.includes(name) ? name : fluxNodeWithheldRecords(name, texts)] = fluxNodeWithheldRecords(value, texts);
  }
  return {
    ...carried, inputs,
    ...(carried.options === undefined ? {} : { options: fluxNodeWithheldRecords(carried.options, texts) }),
    ...(carried.overrides === undefined ? {} : { overrides: fluxNodeWithheldRecords(carried.overrides, texts) }),
    ...(carried.context?.processing === undefined ? {} : { context: { ...carried.context, processing: fluxNodeWithheldRecords(carried.context.processing, texts) } })
  };
}
