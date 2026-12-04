import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER, type EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";

/** A saved step's parameters as its client is sent them: a data action's without the record output Core keeps beside them. */
export function environmentParametersWithoutRecordOutput(action: EnvironmentAction, parameters: JsonObject): JsonObject {
  if (action.returns !== "data" || !Object.hasOwn(parameters, ENVIRONMENT_RECORD_OUTPUT_PARAMETER)) return parameters;
  return Object.fromEntries(Object.entries(parameters).filter(([name]) => name !== ENVIRONMENT_RECORD_OUTPUT_PARAMETER)) as JsonObject;
}
