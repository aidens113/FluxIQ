import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import { environmentCellForModel } from "./cell.ts";

/** A value's own text where the model may read all of it as it stands; undefined where any of it is withheld. */
export function environmentValueWords(environment: Environment, value: string, held: EnvironmentHeldValues): string | undefined {
  return environmentCellForModel(environment, value, held) === value ? value : undefined;
}
