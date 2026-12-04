import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";
import { environmentExtractionAccount } from "./extraction-account.ts";
import { environmentListCode } from "./list-code.ts";

/**
 * What a dispatched read says of itself beside its rows, under the names Core's
 * record capture takes them by (`engine/automation/records/read/`): its own
 * account, its list and its place in it.
 */
export function environmentDataAccount(environment: Environment, data: EnvironmentReadData, held: EnvironmentHeldValues): JsonObject {
  return {
    extraction: environmentExtractionAccount(environment, data, held),
    ...(data.list === undefined ? {} : { listKey: environmentListCode(environment, data.list) }),
    ...(data.list?.place === undefined ? {} : { place: data.list.place })
  };
}
