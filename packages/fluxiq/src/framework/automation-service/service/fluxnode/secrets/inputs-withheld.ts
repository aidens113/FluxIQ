import { FLUXIQ_RUNTIME_WITHHELD_VALUE } from "../../../../../runtime/index.ts";
import type { JsonObject } from "../../../../../core/index.ts";

/**
 * The names of the inputs a run's record withheld something in (`./withheld-carried.ts`): its secret inputs, any other
 * input a secret's text was in, and the input a pipeline's mapped secrets were read from. A resume after a restart gives
 * each of them again (`./resume-inputs.ts`), since none can be used as it was kept.
 */
export function fluxNodeInputsWithheld(inputs: JsonObject): string[] {
  return Object.keys(inputs).filter((name) => (JSON.stringify(inputs[name]) ?? "").includes(FLUXIQ_RUNTIME_WITHHELD_VALUE));
}
