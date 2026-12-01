import { environmentActionInputSchema, type EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { DomainOutputDefinition } from "../../../domains/index.ts";
import type { EnvironmentNames } from "../names/index.ts";

/** One action as a domain output. */
export function environmentOutputDefinition(names: EnvironmentNames, name: string, action: EnvironmentAction): DomainOutputDefinition {
  return {
    id: names.action(name),
    title: name,
    description: action.description,
    schema: environmentActionInputSchema(action),
    capabilities: [names.capability],
    safety: action.lasting === undefined
      ? { level: "safe" }
      : { level: action.lasting === "money" || action.lasting === "delete" ? "destructive" : "review", reversible: false }
  };
}
